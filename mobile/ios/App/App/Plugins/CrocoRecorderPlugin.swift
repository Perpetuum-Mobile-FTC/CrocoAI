import AVFoundation
import Capacitor
import UIKit

/// Meeting recorder in ~60 s AAC .m4a segments that keeps going with the screen locked (UIBackgroundModes audio).
/// Contract (app/public/js/native.js createNativeRecorder):
///   start({ segmentSeconds }) -> { sessionId }   stop()   status() -> { recording, sessionId? }
///   pending() -> { segments: [{ sessionId, seq, path }] } (closed segments only)   read({ path }) -> { base64 }
///   remove({ path })   event segment { sessionId, seq, path } after each closed segment.
/// Files: Application Support/recordings/<sessionId>/<seq>.m4a; "<seq>.part.m4a" while being written.
/// Registered by MainViewController.capacitorDidLoad (local plugin). All state lives on the main queue.
@objc(CrocoRecorderPlugin)
public class CrocoRecorderPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioRecorderDelegate {
    public let identifier = "CrocoRecorderPlugin"
    public let jsName = "CrocoRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    private static let maxSeq = 100_000 // the server ignores higher seqs
    private static let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: 44_100,
        AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: 64_000,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
    ]

    private let store = SegmentStore()
    private var sessionId: String?
    private var segmentSeconds: TimeInterval = 60
    private var nextSeq = 0
    private var recorder: AVAudioRecorder?
    private var recorderSeq = 0
    private var timer: DispatchSourceTimer?
    private var interrupted = false // a phone call (or Siri, alarm) took the microphone; resume when it ends
    private var retryScheduled = false

    override public func load() {
        store.discardUnfinished() // a segment cut by an app kill has no moov atom: unplayable
        let nc = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        nc.addObserver(self, selector: #selector(onInterruption(_:)), name: AVAudioSession.interruptionNotification, object: session)
        nc.addObserver(self, selector: #selector(onRouteChange(_:)), name: AVAudioSession.routeChangeNotification, object: session)
        nc.addObserver(self, selector: #selector(onMediaReset(_:)), name: AVAudioSession.mediaServicesWereResetNotification, object: session)
        nc.addObserver(self, selector: #selector(onBecameActive(_:)), name: UIApplication.didBecomeActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(onTerminate(_:)), name: UIApplication.willTerminateNotification, object: nil)
    }

    // MARK: - Plugin methods

    @objc func start(_ call: CAPPluginCall) {
        let seconds = call.getDouble("segmentSeconds") ?? 60
        guard seconds >= 5, seconds <= 600 else { return call.reject("segmentSeconds must be between 5 and 600") }
        requestMicrophone { granted in
            DispatchQueue.main.async {
                guard granted else { return call.reject("Permisiunea pentru microfon e refuzată.") }
                guard self.sessionId == nil else { return call.reject("Înregistrarea e deja pornită.") }
                let sid = SegmentStore.newSessionId()
                do {
                    try self.activateSession()
                    self.sessionId = sid
                    self.segmentSeconds = seconds
                    self.nextSeq = 0
                    self.interrupted = false
                    try self.startSegment()
                } catch {
                    self.reset()
                    return call.reject(error.localizedDescription)
                }
                call.resolve(["sessionId": sid])
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.sessionId != nil { self.finishSegment() }
            self.reset()
            call.resolve()
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [String: Any] = ["recording": self.sessionId != nil]
            if let sid = self.sessionId { out["sessionId"] = sid }
            call.resolve(out)
        }
    }

    @objc func pending(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let segments = self.store.closedSegments().map { ["sessionId": $0.sessionId, "seq": $0.seq, "path": $0.path] }
            call.resolve(["segments": segments])
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let url = store.url(forPath: call.getString("path")) else { return call.reject("invalid path") }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let data = try? Data(contentsOf: url) else { return call.reject("not found") }
            call.resolve(["base64": data.base64EncodedString()])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let url = store.url(forPath: call.getString("path")) else { return call.reject("invalid path") }
        DispatchQueue.main.async {
            self.store.remove(url, keepDirOf: self.sessionId)
            call.resolve()
        }
    }

    // MARK: - Recording

    private func requestMicrophone(_ done: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission(completionHandler: done)
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission(done)
        }
    }

    /// Built-in (or wired) microphone, sound to the speaker; Bluetooth only as output (A2DP), so AirPods in an
    /// ear don't turn the room recording into a 16 kHz headset-mic one.
    private func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP])
        try session.setActive(true)
    }

    private func makeRecorder(seq: Int) throws -> AVAudioRecorder {
        guard let sid = sessionId else { throw RecorderError("no session") }
        guard seq <= Self.maxSeq else { throw RecorderError("too many segments") }
        let rec = try AVAudioRecorder(url: try store.partURL(sessionId: sid, seq: seq), settings: Self.settings)
        rec.delegate = self
        guard rec.prepareToRecord() else { throw RecorderError("Microfonul nu poate fi pregătit.") }
        return rec
    }

    private func startSegment() throws {
        let seq = nextSeq
        let rec = try makeRecorder(seq: seq)
        guard rec.record() else {
            rec.deleteRecording()
            throw RecorderError("Microfonul nu poate porni (folosit de altă aplicație?).")
        }
        nextSeq = seq + 1
        recorder = rec
        recorderSeq = seq
        scheduleRotation()
    }

    /// Next segment: the new file is prepared before the old one stops, so the gap is only stop() + record().
    private func rotate() {
        guard sessionId != nil, !interrupted else { return }
        let seq = nextSeq
        let next = try? makeRecorder(seq: seq)
        if next != nil { nextSeq = seq + 1 }
        finishSegment()
        guard let rec = next, rec.record() else {
            next?.deleteRecording()
            if next != nil { nextSeq = seq }
            restartLater()
            return
        }
        recorder = rec
        recorderSeq = seq
        scheduleRotation()
    }

    /// Stops the current segment, publishes it (rename + event); a segment without audio is deleted instead.
    private func finishSegment() {
        timer?.cancel()
        timer = nil
        guard let rec = recorder, let sid = sessionId else { return }
        recorder = nil
        let hasAudio = rec.currentTime >= 0.5 || (!rec.isRecording && fileSize(rec.url) > 4096)
        rec.stop()
        if !hasAudio {
            rec.deleteRecording()
            if recorderSeq == nextSeq - 1 { nextSeq = recorderSeq } // nothing allocated after it: reuse the seq
            return
        }
        guard let seg = store.close(sessionId: sid, seq: recorderSeq) else { return }
        notifyListeners("segment", data: ["sessionId": seg.sessionId, "seq": seg.seq, "path": seg.path])
    }

    private func fileSize(_ url: URL) -> Int {
        (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    }

    private func scheduleRotation() {
        timer?.cancel()
        let t = DispatchSource.makeTimerSource(queue: .main)
        t.schedule(deadline: .now() + segmentSeconds)
        t.setEventHandler { [weak self] in self?.rotate() }
        t.resume()
        timer = t
    }

    /// The microphone could not be reopened right now: try again in a few seconds (and when the app comes back).
    private func restartLater() {
        interrupted = true
        guard !retryScheduled else { return }
        retryScheduled = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            self?.retryScheduled = false
            self?.resume()
        }
    }

    private func resume() {
        guard sessionId != nil, interrupted, recorder == nil else { return }
        do {
            try activateSession()
            try startSegment()
            interrupted = false
        } catch {
            CAPLog.print("CrocoRecorder: resume failed: \(error.localizedDescription)")
            restartLater()
        }
    }

    private func reset() {
        timer?.cancel()
        timer = nil
        recorder?.stop()
        recorder = nil
        let wasActive = sessionId != nil
        sessionId = nil
        interrupted = false
        if wasActive { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }

    // MARK: - System events (posted on arbitrary threads)

    @objc private func onInterruption(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async {
            guard self.sessionId != nil else { return }
            switch type {
            case .began:
                self.finishSegment() // the call paused the recorder: close what we have
                self.interrupted = true
            case .ended:
                self.resume() // also without .shouldResume: the meeting is still going on
            @unknown default:
                break
            }
        }
    }

    /// A microphone appeared or went away (headset plugged/unplugged): start a fresh segment on the new input.
    @objc private func onRouteChange(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw),
              reason == .newDeviceAvailable || reason == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async {
            guard self.sessionId != nil, !self.interrupted, self.recorder != nil else { return }
            self.rotate()
        }
    }

    @objc private func onMediaReset(_ note: Notification) {
        DispatchQueue.main.async {
            guard self.sessionId != nil else { return }
            self.finishSegment()
            self.interrupted = true
            self.resume()
        }
    }

    @objc private func onBecameActive(_ note: Notification) {
        DispatchQueue.main.async { self.resume() }
    }

    /// Swiped away while recording: close the segment so pending() uploads it on the next launch.
    @objc private func onTerminate(_ note: Notification) {
        let close = { if self.sessionId != nil { self.finishSegment() } }
        if Thread.isMainThread { close() } else { DispatchQueue.main.sync(execute: close) }
    }

    public func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        DispatchQueue.main.async {
            guard recorder === self.recorder else { return }
            CAPLog.print("CrocoRecorder: encode error: \(error?.localizedDescription ?? "unknown")")
            self.rotate()
        }
    }
}

private struct RecorderError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

/// recordings/<sessionId>/<seq>.m4a under Application Support (not backed up, readable with the screen locked).
struct SegmentStore {
    struct Segment {
        let sessionId: String
        let seq: Int
        let path: String
    }

    private let fm = FileManager.default
    private let base: URL // parent of "recordings"
    private var root: URL { base.appendingPathComponent("recordings", isDirectory: true) }

    init(base: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]) {
        self.base = base
    }

    static func newSessionId() -> String {
        let ms = Int64(Date().timeIntervalSince1970 * 1000)
        return "\(ms)-\(String(format: "%06x", Int.random(in: 0..<0x1000000)))"
    }

    func partURL(sessionId: String, seq: Int) throws -> URL {
        var dir = root.appendingPathComponent(sessionId, isDirectory: true)
        if !fm.fileExists(atPath: dir.path) {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true,
                                   attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? dir.setResourceValues(values)
        }
        return dir.appendingPathComponent("\(seq).part.m4a")
    }

    /// "<seq>.part.m4a" -> "<seq>.m4a": from now on pending() lists it.
    func close(sessionId: String, seq: Int) -> Segment? {
        let dir = root.appendingPathComponent(sessionId, isDirectory: true)
        let to = dir.appendingPathComponent("\(seq).m4a")
        do {
            try fm.moveItem(at: dir.appendingPathComponent("\(seq).part.m4a"), to: to)
        } catch {
            CAPLog.print("CrocoRecorder: closing segment \(seq) failed: \(error.localizedDescription)")
            return nil
        }
        return Segment(sessionId: sessionId, seq: seq, path: "recordings/\(sessionId)/\(seq).m4a")
    }

    func closedSegments() -> [Segment] {
        var out: [Segment] = []
        for sid in (try? fm.contentsOfDirectory(atPath: root.path)) ?? [] where Self.isSessionId(sid) {
            for name in (try? fm.contentsOfDirectory(atPath: root.appendingPathComponent(sid).path)) ?? [] {
                guard let seq = Self.closedSeq(name) else { continue }
                out.append(Segment(sessionId: sid, seq: seq, path: "recordings/\(sid)/\(name)"))
            }
        }
        return out.sorted { ($0.sessionId, $0.seq) < ($1.sessionId, $1.seq) }
    }

    /// Only "recordings/<sessionId>/<seq>.m4a" paths from pending() / segment events: nothing else is readable.
    func url(forPath path: String?) -> URL? {
        guard let parts = path?.split(separator: "/", omittingEmptySubsequences: false).map(String.init),
              parts.count == 3, parts[0] == "recordings", Self.isSessionId(parts[1]), Self.closedSeq(parts[2]) != nil
        else { return nil }
        return root.appendingPathComponent(parts[1], isDirectory: true).appendingPathComponent(parts[2])
    }

    /// Deletes the file, and its session folder once empty (unless it is the session being recorded).
    func remove(_ url: URL, keepDirOf activeSession: String?) {
        try? fm.removeItem(at: url)
        let dir = url.deletingLastPathComponent()
        if dir.lastPathComponent != activeSession, ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? ["x"]).isEmpty {
            try? fm.removeItem(at: dir)
        }
    }

    /// Unfinished segments left by a killed process, and the folders that end up empty.
    func discardUnfinished() {
        for sid in (try? fm.contentsOfDirectory(atPath: root.path)) ?? [] {
            let dir = root.appendingPathComponent(sid, isDirectory: true)
            let names = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
            for name in names where name.hasSuffix(".part.m4a") {
                try? fm.removeItem(at: dir.appendingPathComponent(name))
            }
            if ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? ["x"]).isEmpty { try? fm.removeItem(at: dir) }
        }
    }

    static func isSessionId(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 64 && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
    }

    /// "12.m4a" -> 12; anything else (part files, "012.m4a", other names) -> nil.
    static func closedSeq(_ name: String) -> Int? {
        guard name.hasSuffix(".m4a") else { return nil }
        let digits = name.dropLast(4)
        guard !digits.isEmpty, digits.count <= 6, digits.allSatisfy({ $0.isASCII && $0.isNumber }),
              digits == "0" || !digits.hasPrefix("0"), let n = Int(digits), n <= 100_000 else { return nil }
        return n
    }
}

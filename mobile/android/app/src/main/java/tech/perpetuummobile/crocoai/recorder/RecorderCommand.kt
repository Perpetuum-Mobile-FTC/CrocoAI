package tech.perpetuummobile.crocoai.recorder

/** What RecorderService.onStartCommand does (pure, so it is unit-tested without the Android runtime). */
enum class RecorderCommand { START, STOP, IGNORE }

/** [action]: the intent action ("Oprește" on the notification = [RecorderService.ACTION_STOP]); [sessionExtra]: start(). */
fun recorderCommand(action: String?, sessionExtra: String?): RecorderCommand = when {
    action == RecorderService.ACTION_STOP -> RecorderCommand.STOP
    action == null && sessionExtra != null -> RecorderCommand.START
    else -> RecorderCommand.IGNORE
}

process.env.WA_BURST_MS = "0"; // no waiting for more messages in tests (services/wa-burst.js)
// Clears every AI provider credential (docs/design-ai-fallback.md) so no test ever reaches a real
// model - e.g. inside the production container, where GROQ_API_KEY is set for transcription.
// Loaded for every test file via `node --require ./test/_ai-env.js` (package.json) and called
// explicitly by tests that assert "AI not configured".
const AI_PROVIDER_ENV = [
  "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN_BACKUP",
  "QWEN_BASE_URL", "QWEN_API_KEY", "QWEN_MODEL", "GROQ_API_KEY", "GROQ_CHAT_MODEL",
];

function clearAiProviderEnv() {
  for (const k of AI_PROVIDER_ENV) delete process.env[k];
}

clearAiProviderEnv();

// The nightly reading of the WhatsApp groups (services/wa-scan.js) is off in every test unless the test itself turns it on:
// a scheduler tick must never reach a model.
process.env.WA_SCAN_ENABLED = "0";

module.exports = { clearAiProviderEnv, AI_PROVIDER_ENV };

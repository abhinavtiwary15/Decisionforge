const { requestGemini, geminiConfigured } = require('../pipeline/aiService');
const { createCaseMailbox } = require('../server/case-gmail');

async function checkGemini() {
  if (!geminiConfigured()) return 'unconfigured';
  const answer = await requestGemini({
    contents: [{ role: 'user', parts: [{ text: 'Call the synthetic readiness fixture tool without arguments.' }] }],
    tools: [{ functionDeclarations: [{ name: 'fixture_ready', description: 'Report synthetic readiness.' }] }],
    toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['fixture_ready'] } },
    generationConfig: { maxOutputTokens: 600 },
  }, { timeoutMs: 8000 });
  const calls = answer.parts.filter(part => part.functionCall);
  if (calls.length !== 1 || calls[0].functionCall.name !== 'fixture_ready' || Object.keys(calls[0].functionCall.args || {}).length) {
    throw new Error('Unexpected tool response.');
  }
  return 'verified';
}

async function checkMailbox() {
  const mailbox = createCaseMailbox();
  if (!mailbox) return 'unconfigured';
  await mailbox.check();
  return 'sender_verified';
}

Promise.allSettled([checkGemini(), checkMailbox()]).then(results => {
  const [gemini, gmail] = results.map(result => result.status === 'fulfilled' ? result.value : 'failed');
  const failure = results[0].reason;
  const geminiDetail = failure && {
    code: /^[a-z_]{1,35}$/.test(failure.code || '') ? failure.code : 'transport_or_response',
    ...(Number.isInteger(failure.status) && { http_status: failure.status }),
    ...(/^[A-Z_]{1,25}$/.test(failure.cause?.code || '') && { transport: failure.cause.code }),
  };
  console.log(JSON.stringify({ gemini_tool_call: gemini, gmail_sender_identity: gmail, ...(geminiDetail && { gemini_detail: geminiDetail }) }));
  if (gemini !== 'verified' || gmail !== 'sender_verified') process.exitCode = 1;
});

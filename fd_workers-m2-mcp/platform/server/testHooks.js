// Test-only endpoints (enabled with LM_TEST_HOOKS=1): move the clock, read state.
export function mountTestHooks(app, ctx) {
  app.post('/__test/clock', (req, res) => {
    if (req.body?.release) ctx.clock.release();
    else if (req.body?.at) ctx.clock.set(req.body.at);
    else if (req.body?.advance_ms) ctx.clock.advance(Number(req.body.advance_ms));
    res.json({ now: ctx.nowIso() });
  });

  // Raises an unexpected error, to check what the server logs and answers.
  app.post('/__test/boom', () => {
    throw new Error('boom');
  });
}

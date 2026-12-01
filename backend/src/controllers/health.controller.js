/**
 * Health check controller confirming the backend service is responsive.
 */
export function getHealth(req, res) {
  res.status(200).json({
    status: 'ok',
    service: 'IntentFlow Backend',
    message: 'IntentFlow backend is running',
    timestamp: new Date().toISOString(),
  });
}

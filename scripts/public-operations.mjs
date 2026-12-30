/** Every documented operation that answers without a sign-in, HEAD beside its GET. The closed list: an
 * operation that is not here refuses an anonymous caller. The unit suite holds it against the gate and the
 * API description, and the gate journey against a running instance. */
export const PUBLIC_OPERATIONS = [
  'GET /api/health',
  // The ways in: nobody has a session yet.
  'GET /api/auth/entry', 'POST /api/auth/setup', 'POST /api/auth/sign-in', 'POST /api/auth/redeem', 'POST /api/auth/link',
  'POST /api/auth/external/start', 'POST /api/auth/external/arrive',
  // A published map as its reader opens it, under the publication's token.
  'GET /api/published/{token}', 'POST /api/published/{token}/extent/{layerId}',
  'GET /api/published/{token}/widget-values', 'POST /api/published/{token}/widget-values',
  'POST /api/published/{token}/render/{layerId}', 'GET /api/published/{token}/tiles/{layerId}/{z}/{x}/{y}',
  'GET /api/published/{token}/basemaps/satellite', 'GET /api/published/{token}/basemaps/satellite/tiles/{z}/{x}/{y}',
];

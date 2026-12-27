export function starterMatrix({ project, localUrl, serverUrl }) {
  return {
    version: '1.1.0',
    project,
    sealed: false,
    sealedAt: null,
    designHash: null,
    environments: {
      local: { targetUrl: localUrl || 'http://localhost:3000', startedAt: null },
      server: { targetUrl: serverUrl || null, deployId: null, startedAt: null },
    },
    cases: [
      {
        id: 'TC-001',
        surface: '/ (Home Page)',
        element: 'Primary CTA Button',
        title: 'Click primary button, verify response & survive F5 hard refresh',
        category: 'happy',
        steps: ['Open page', 'Click primary CTA button', 'Press F5 reload and verify state persists'],
        expected: 'Action succeeds, UI updates with 0 console errors, state persists after reload',
      },
      {
        id: 'TC-002',
        surface: '/ (Form Validation)',
        element: 'Submit Button with Empty/Invalid Inputs',
        title: 'Reject empty and malformed input + double-click debounce',
        category: 'validation_empty_error',
        steps: ['Leave required fields empty and click Submit', 'Enter invalid/oversized payload and double-click Submit'],
        expected: 'Clear validation message shown, no duplicate requests or unhandled exceptions',
      },
      {
        id: 'TC-003',
        surface: 'Global UI States & Mobile Viewport',
        element: 'Loading / Empty / Error States + 375x812 Layout',
        title: 'Verify Loading, Empty, Error states and 375px mobile responsiveness',
        category: 'ui_states',
        steps: ['Inspect loading skeleton, empty list state, and simulated API error state', 'Resize viewport to 375x812'],
        expected: 'All states render cleanly; no clipped or unreachable buttons on mobile',
      },
      {
        id: 'TC-004',
        surface: 'Remote Server Deployment Parity',
        element: 'HTTPS / CORS / Zero-Localhost Leak / Deep-Link F5 Refresh',
        title: 'Verify zero localhost leaks, zero asset 404s, CORS/HTTPS clean, and sub-route F5 reload on server',
        category: 'deploy_parity',
        steps: [
          'Open deployed server URL and inspect Network tab for any localhost/127.0.0.1 requests or 404 assets',
          'Navigate to a sub-route and trigger hard browser reload (F5)',
          'Verify real server database write & read round-trip',
        ],
        expected: 'Zero localhost references, zero 404/CORS/Mixed-Content errors, sub-route F5 returns 200, DB persists',
      },
    ],
    results: { local: {}, server: {} },
    history: [],
  };
}

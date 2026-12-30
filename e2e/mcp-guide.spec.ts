import { test, expect } from '@playwright/test';

for (const theme of ['light', 'dark']) test(`MCP server card in Settings: ${theme}, copy, keyboard, held check and retry`, async ({ page, context, request }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(theme => localStorage.setItem('dezfil-theme', theme), theme);
  const description = await (await request.get('/api/openapi.json')).json();
  const expectedCount = Object.values(description.paths).flatMap(item => Object.entries(item as Record<string, Record<string, unknown>>)).filter(([method, operation]) => /^(get|post|put|patch|delete)$/.test(method) && operation['x-tool'] !== false).length;
  await page.goto('/settings/tokens');
  const card = page.getByRole('region', { name: 'MCP server' });
  await expect(card).toBeVisible();
  // The tab holds the tokens first, then the MCP server card.
  await expect(page.locator('[data-tab="tokens"] > section')).toHaveCount(2);
  expect(await page.locator('[data-tab="tokens"] > section').evaluateAll(sections => sections.map(section => section.id))).toEqual(['tokens', 'mcp']);
  const endpoint = new URL('/api/mcp', page.url()).href;
  await expect(card.getByText(endpoint, { exact: true })).toBeVisible();
  await expect(card.getByText('Create it in the card above.', { exact: false })).toBeVisible();
  await expect(card.locator('a[href^="/settings"]')).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'API reference', exact: true })).toHaveAttribute('href', '/developer');
  await expect(card.getByRole('link', { name: 'API contract and edit revisions', exact: true })).toHaveAttribute('href', '/api/openapi.json');
  const selector = card.getByLabel('MCP client');
  expect(await selector.evaluate(element => element.tagName)).toBe('SELECT');
  // macOS opens a closed native select on ArrowDown; selecting is platform-specific.
  await selector.selectOption('Codex');
  await expect(selector).toHaveValue('Codex');
  for (const [client, boxes] of [['Claude Code', ['Claude Code command']], ['Codex', ['Codex command', 'Codex config.toml']], ['Cursor', ['Cursor mcp.json']]] as const) {
    await selector.selectOption(client);
    await expect(card.getByRole('group')).toHaveCount(boxes.length);
    await selector.focus();
    // From the choice, Tab meets each box's own Copy, then the client's documentation.
    for (const name of boxes) {
      const box = card.getByRole('group', { name, exact: true });
      const shown = await box.locator('pre').innerText();
      expect(shown).toContain(endpoint);
      expect(shown).toContain('DEZFIL_API_TOKEN');
      expect(shown).not.toContain('dz_token_');
      await page.keyboard.press('Tab');
      await expect(box.getByRole('button', { name: 'Copy', exact: true })).toBeFocused();
      const [text, button] = [await box.locator('pre').boundingBox(), await box.getByRole('button').boundingBox()];
      expect(text!.x + text!.width, `${name}: Copy beside the text`).toBeLessThanOrEqual(button!.x);
      await page.keyboard.press('Enter');
      await expect(box.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
    }
    await page.keyboard.press('Tab');
    await expect(card.getByRole('link', { name: 'Client documentation' })).toBeFocused();
  }
  await selector.selectOption('Claude Desktop');
  await expect(card.getByText(/^Unsupported: remote custom connectors/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Copy', exact: true })).toHaveCount(0);
  const tested = card.getByText('Tested from this browser. Your client uses its own token.');
  await expect(tested).toHaveCount(0);
  const productCalls: string[] = [], toolCalls: string[] = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && pathname !== '/api/mcp') productCalls.push(pathname);
    if (pathname === '/api/mcp' && request.postDataJSON()?.method === 'tools/call') toolCalls.push(request.postData()!);
  });
  await card.getByRole('button', { name: 'Check connection' }).click();
  await expect(card.getByText(`Connected. ${expectedCount} tools available.`)).toBeVisible();
  await expect(tested).toBeVisible();
  expect(productCalls).toEqual([]); expect(toolCalls).toEqual([]);
  let hold = true;
  const held: import('@playwright/test').Route[] = [];
  await page.route('**/api/mcp', async route => { if (hold) held.push(route); else await route.continue(); });
  const started = Date.now();
  await card.getByRole('button', { name: 'Check connection' }).click();
  await expect(card.getByText('Checking connection…')).toBeVisible();
  await expect(card.getByRole('alert')).toHaveText('The MCP server didn’t answer in time. Try again in a moment.', { timeout: 11_500 });
  expect(Date.now() - started).toBeLessThan(11_500);
  await expect(card.getByRole('button', { name: 'Check connection' })).toBeEnabled();
  hold = false; for (const route of held) await route.abort().catch(() => {});
  await card.getByRole('button', { name: 'Check connection' }).click();
  await expect(card.getByText(`Connected. ${expectedCount} tools available.`)).toBeVisible();
  expect(productCalls).toEqual([]); expect(toolCalls).toEqual([]);
  // No answer of any kind, then an answer that is an error.
  await page.unroute('**/api/mcp');
  for (const [answer, words] of [
    [(route: import('@playwright/test').Route) => route.abort(), 'This browser couldn’t reach the MCP server. Check your connection, then try again.'],
    [(route: import('@playwright/test').Route) => route.fulfill({ status: 502, body: 'upstream' }), 'The MCP server answered with an error. Try again in a moment.'],
  ] as const) {
    await page.route('**/api/mcp', answer);
    await card.getByRole('button', { name: 'Check connection' }).click();
    await expect(card.getByRole('alert')).toHaveText(words);
    await page.unroute('**/api/mcp');
  }
  await card.screenshot({ path: `test-results/mcp-guide-${theme}.png` });
});

test('the API reference page has no MCP card, its own name, the old docs address, and a way to the card', async ({ page }) => {
  await page.goto('/docs');
  await expect(page).toHaveURL(/\/developer$/);
  await expect(page.getByRole('heading', { level: 1, name: 'API reference' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'MCP server' })).toHaveCount(0);
  // No rail entry for it, and no path in the bar: its title names it.
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Developer', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Set up an MCP client', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/tokens#mcp-heading$/);
  await expect(page.getByRole('region', { name: 'MCP server' })).toBeInViewport();
});

test('the API reference starts with who may do what, whole on a phone too, and lists every call', async ({ page, request }) => {
  const description = await (await request.get('/api/openapi.json')).json();
  const calls = Object.values(description.paths).flatMap(item => Object.keys(item as object)).filter(method => /^(get|post|put|patch|delete)$/.test(method)).length;
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/developer');
    const table = page.getByRole('table').first();
    await expect(table.getByRole('row').first()).toHaveText('Who may do whatViewerEditorOwner');
    await expect(table.getByRole('row', { name: 'Publish or delete' }).getByRole('cell')).toHaveText(['No', 'No', 'Yes']);
    const fits = await table.evaluate(element => {
      const edge = document.documentElement.clientWidth;
      return [element, ...element.querySelectorAll('th, td')].every(part => part.getBoundingClientRect().right <= edge && part.scrollWidth <= part.clientWidth + 1);
    });
    expect(fits, `the table at ${width}`).toBe(true);
  }
  await expect(page.locator('code', { hasText: /^\/api\// })).toHaveCount(calls);
  await expect(page.getByRole('heading', { level: 2, name: 'Connections', exact: true })).toBeVisible();
});

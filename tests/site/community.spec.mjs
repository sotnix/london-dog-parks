// Comments, photos, places added by visitors and signing in, against the real database rules. All of this existed before 2027.
import { test, expect, open, openPlace, details, closeAll, settled, signedIn, visitor, toast, pastBotTrap, signInBox, postForm, openPostForm, pick, submitPost, agreeTerms, rep, isPhone, rowIds, hasVisits } from '../lib/fixtures.mjs';
import { png } from '../lib/png.mjs';

const ID = 'P009';
const picture = (n = 1) => ({ name: `dog${n}.png`, mimeType: 'image/png', buffer: png(640, 400, n * 40) });
const comment = (b, u, text, o = {}) => b.as(u, async (tx) => (await tx.query('insert into public.reports (place_id,status,comment,nickname) values ($1,$2,$3,$4) returning id', [o.place || ID, o.status || 'comment', text, o.nick || null])).rows[0], { ip: o.ip || '198.51.100.9' });

test.describe('reading', () => {
  test('anyone sees comments and old reports; markup is shown as text; hidden ones are not shown', async ({ page, backend }) => {
    const a = await backend.user('ann@example.com');
    await comment(backend, a, 'Nice <b>shade</b> <img src=x onerror="window.hacked=1">', { nick: '<i>Ann</i>' });
    await comment(backend, a, 'Gate latch is loose', { status: 'gate_broken' });
    const h = await comment(backend, a, 'rude words');
    await backend.asAdminSql('update public.reports set hidden=true where id=$1', [h.id]);
    await openPlace(page, ID);
    await expect(rep(page)).toContainText('Nice <b>shade</b> <img src=x');
    await expect(rep(page)).toContainText('<i>Ann</i>');
    await expect(rep(page)).toContainText('Gate latch is loose');
    await expect(rep(page)).not.toContainText('rude words');
    await expect(rep(page).getByRole('button', { name: /^(edit|delete)$/i })).toHaveCount(0);
    expect(await page.evaluate(() => window.hacked)).toBeUndefined();
  });
  test('Supabase fails: comments and photos say so, and Try again works', async ({ page, backend }) => {
    const a = await backend.user('ann@example.com');
    await comment(backend, a, 'Back again');
    backend.down = true;
    await openPlace(page, ID);
    await expect(rep(page)).toContainText(/could not be loaded/i, { timeout: 15_000 });
    await expect(details(page).locator('.pho')).toContainText(/could not be loaded/i, { timeout: 15_000 });
    backend.down = false;
    await rep(page).getByRole('button', { name: 'Try again' }).click();
    await expect(rep(page)).toContainText('Back again');
    await settled(page);
    await expect(details(page), 'the place stays open after Try again').toBeVisible();
  });
});

test.describe('signing in', () => {
  test('posting while signed out opens the sign-in box; Cancel and Escape close it and nothing is posted', async ({ page, backend }) => {
    await openPlace(page, ID);
    await openPostForm(page);
    const ask = async () => {
      if (hasVisits()) { await pastBotTrap(page); await pick(page, 'stars', 4); await postForm(page).locator('textarea').fill('Hello'); await submitPost(page); } else await rep(page).getByRole('button', { name: 'Sign in to post' }).click();
      await expect(signInBox(page)).toBeVisible();
    };
    await ask();
    await signInBox(page).getByRole('button', { name: 'Cancel' }).locator('visible=true').click();
    await expect(signInBox(page)).toBeHidden();
    await ask();
    await page.keyboard.press('Escape');
    await expect(signInBox(page)).toBeHidden();
    await expect(details(page)).toBeVisible();
    expect(await backend.sql('select count(*)::int n from public.reports')).toEqual([{ n: 0 }]);
  });
  test('Continue with Google comes back to the map signed in', async ({ page, backend }) => {
    await openPlace(page, ID);
    await details(page).locator('.pho .addph').click();
    await signInBox(page).getByRole('button', { name: 'Continue with Google' }).click();
    await expect(toast(page)).toContainText('Signed in as ' + backend.googleUser);
    expect(page.url()).not.toContain('access_token');
    expect(await page.evaluate(() => window.LDP_AUTH.signedIn())).toBe(true);
    await page.reload();
    await expect.poll(() => page.evaluate(() => window.LDP_AUTH?.signedIn())).toBe(true);
  });
  test('Google refusing shows why', async ({ page }) => {
    await page.goto('/?error=access_denied&error_description=The+user+said+no');
    await expect(toast(page)).toContainText('Google sign-in did not finish: The user said no');
    expect(page.url()).not.toContain('error_description');
  });
  test.describe('with email codes switched on', () => {
    test.use({ reportsConfig: { emailCode: true } });
    test('bad address, wrong code, right code', async ({ page }) => {
      await openPlace(page, ID);
      await details(page).locator('.pho .addph').click();
      const box = signInBox(page);
      await box.getByLabel('Email').fill('not an address'); await box.getByRole('button', { name: 'Email me a code' }).click();
      await expect(box).toContainText('Please enter your email address');
      await box.getByLabel('Email').fill('Cat@Example.com'); await box.getByRole('button', { name: 'Email me a code' }).click();
      await expect(box).toContainText('We sent a code to cat@example.com');
      await box.getByLabel('Code').fill('999999'); await box.getByRole('button', { name: 'Sign in' }).click();
      await expect(box).toContainText('wrong or has expired');
      await box.getByLabel('Code').fill('123456'); await box.getByLabel('Code').press('Enter');
      await expect(box).toBeHidden();
      await expect(toast(page)).toContainText('Signed in as cat@example.com');
    });
  });
});

test.describe('own comments', () => {
  test('post, then it is there for others', async ({ page, backend, browser }) => {
    const a = await backend.user('ann@example.com'); await signedIn(page, backend, a);
    await openPlace(page, ID);
    const f = await openPostForm(page);
    await pastBotTrap(page);
    if (hasVisits()) await pick(page, 'stars', 4);
    await f.locator('textarea').fill('Lovely <and> green'); await f.locator('input.nick, input[name*=nick], input[name*=name], input[aria-label="Your name"]').first().fill('Ann');
    await submitPost(page);
    await expect(rep(page)).toContainText('Lovely <and> green');
    const [r] = await backend.sql('select place_id, comment, nickname, user_id from public.reports');
    expect(r).toEqual({ place_id: ID, comment: 'Lovely <and> green', nickname: 'Ann', user_id: a.id });
    const other = await visitor(browser, backend, null);
    await openPlace(other, ID);
    await expect(rep(other)).toContainText('Lovely <and> green');
    await other.context().close();
  });
  test('links are refused with a clear reason', async ({ page, backend }) => {
    await signedIn(page, backend, await backend.user('ann@example.com'));
    await openPlace(page, ID);
    const f = await openPostForm(page); await pastBotTrap(page);
    if (hasVisits()) await pick(page, 'stars', 4);
    await f.locator('textarea').fill('see https://spam.example'); await submitPost(page);
    await expect(details(page)).toContainText('Links are not allowed');
    expect((await backend.sql('select 1 from public.reports')).length).toBe(0);
  });
  test('edit and delete your own, not other people\'s', async ({ page, backend }) => {
    const a = await backend.user('ann@example.com'), b = await backend.user('bob@example.com');
    await comment(backend, a, 'mine first'); await comment(backend, b, 'from Bob');
    await signedIn(page, backend, a);
    await openPlace(page, ID);
    await expect(rep(page)).toContainText('from Bob');
    await expect(rep(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(1);
    await rep(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const box = rep(page).locator('form:has(button:text("Save"))').first();
    await box.locator('textarea').fill('mine changed');
    await box.getByRole('button', { name: /^save/i }).click();
    await expect(rep(page)).toContainText('mine changed'); await expect(rep(page)).toContainText('edited');
    await rep(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await rep(page).getByRole('button', { name: 'Keep' }).click();
    await expect(rep(page)).toContainText('mine changed');
    await rep(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(rep(page)).toContainText(/Delete this/);
    await rep(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(rep(page)).not.toContainText('mine changed');
    expect((await backend.sql('select comment from public.reports')).map((r) => r.comment)).toEqual(['from Bob']);
  });
});

test.describe('photos', () => {
  const strip = (page) => details(page).locator('.pho');
  test('signed out: asks to sign in', async ({ page }) => {
    await openPlace(page, ID);
    await strip(page).locator('.addph').click();
    await expect(signInBox(page)).toBeVisible();
  });
  test('upload, wait for approval, seen by others once approved, full screen, delete', async ({ page, backend, browser }) => {
    const a = await backend.user('ann@example.com'); await signedIn(page, backend, a);
    await openPlace(page, ID);
    await expect(strip(page)).toContainText('No photos yet');
    await expect.poll(() => page.evaluate(() => window.LDP_AUTH.signedIn())).toBe(true);
    await strip(page).locator('input[type=file]').setInputFiles([picture(1), picture(2)]);
    await expect(strip(page).locator('.prev img')).toHaveCount(2);
    await strip(page).getByLabel('Caption').fill('By the <gate>');
    await agreeTerms(page); await strip(page).getByRole('button', { name: 'Upload' }).click();
    await expect(strip(page).locator('.th')).toHaveCount(2);
    await expect(strip(page)).toContainText('once they are approved');
    await expect(strip(page).locator('.pend')).toHaveCount(2);
    const rows = await backend.sql('select path, approved, user_id from public.photos');
    expect(rows.every((r) => !r.approved && r.path.startsWith(a.id + '/'))).toBe(true);
    expect([...backend.files.values()].every((f) => f.type === 'image/jpeg' && f.body[0] === 0xff && !f.body.includes('Exif')), 'stored as JPEG with no camera or location data').toBe(true);
    const other = await visitor(browser, backend, null);
    await openPlace(other, ID);
    await expect(details(other).locator('.pho')).toContainText('No photos yet');
    await backend.asAdminSql('update public.photos set approved=true');
    await openPlace(other, ID);
    await expect(details(other).locator('.pho .th')).toHaveCount(2);
    await other.context().close();

    await strip(page).locator('.th').first().click();
    const lb = page.getByRole('dialog', { name: 'Photo' });
    await expect(lb).toContainText('By the <gate>'); await expect(lb).toContainText('1/2');
    await page.keyboard.press('ArrowRight'); await expect(lb).toContainText('2/2');
    await page.keyboard.press('Escape'); await expect(lb).toBeHidden(); await expect(details(page)).toBeVisible();
    await strip(page).locator('.th').first().click();
    await lb.getByRole('button', { name: 'Delete my photo' }).click();
    await lb.getByRole('button', { name: 'Tap again to delete' }).click();
    await expect(strip(page).locator('.th')).toHaveCount(1);
    expect(backend.files.size, 'photo and its small copy are gone from storage').toBe(2);
  });
  test('a file that is not a picture is refused politely', async ({ page, backend }) => {
    await signedIn(page, backend, await backend.user('ann@example.com'));
    await openPlace(page, ID);
    await expect.poll(() => page.evaluate(() => window.LDP_AUTH.signedIn())).toBe(true);
    await strip(page).locator('input[type=file]').setInputFiles({ name: 'x.heic', mimeType: 'image/heic', buffer: Buffer.from('not a picture') });
    await agreeTerms(page); await strip(page).getByRole('button', { name: 'Upload' }).click();
    await expect(strip(page)).toContainText("isn't supported");
    expect(backend.files.size).toBe(0);
  });
});

test.describe('adding a place', () => {
  const AT = [51.4553, -0.0421]; // a residential street, no listed place within 200 m
  const begin = async (page) => { await page.getByRole('button', { name: 'Add a place' }).click(); };
  const bar = (page) => page.getByRole('dialog', { name: 'Choose where the place is' });
  const form = (page) => page.getByRole('dialog', { name: 'Add a place' });
  const centre = async (page, at, z = 17) => { await settled(page); await page.evaluate(([p, z]) => window.DOGMAP.map.setView(p, z, { animate: false }), [at, z]); };

  test('signed out: asks to sign in first', async ({ page }) => {
    await open(page); await begin(page);
    await expect(signInBox(page)).toContainText('to add a place');
  });
  test('add, see it while it waits, approved for everyone, edit sends it back, delete', async ({ page, backend, browser }) => {
    const a = await backend.user('ann@example.com'); await signedIn(page, backend, a);
    await open(page);
    await expect.poll(() => page.evaluate(() => window.LDP_AUTH?.signedIn())).toBe(true);
    await begin(page);
    await bar(page).getByRole('button', { name: 'Next' }).click();
    await expect(bar(page)).toContainText('Zoom in closer first');
    await centre(page, AT);
    await bar(page).getByRole('button', { name: 'Next' }).click();
    await expect(form(page)).toContainText('Lewisham');
    await pastBotTrap(page);
    await form(page).getByRole('button', { name: 'Add place' }).click();
    await expect(form(page)).toContainText('Please give it a name');
    await form(page).getByLabel('Name *').fill('Secret <b>garden</b>');
    await form(page).locator('label', { hasText: 'Fully fenced' }).click();
    await form(page).locator('label', { hasText: 'Water' }).click();
    await form(page).getByLabel('Description').fill('Two gates');
    await form(page).locator('input[type=file]').setInputFiles(picture(3));
    await agreeTerms(page); await form(page).getByRole('button', { name: 'Add place' }).click();
    await expect(toast(page)).toContainText('once it is approved');
    await expect(details(page)).toContainText('Secret <b>garden</b>');
    await expect(details(page)).toContainText('Waiting for approval');
    const [p] = await backend.sql('select id, name, lat, lng, enclosed, features, approved, user_id from public.user_places');
    expect(p).toMatchObject({ name: 'Secret <b>garden</b>', enclosed: 'yes', features: ['water'], approved: false, user_id: a.id });
    expect(Math.abs(p.lat - AT[0]) + Math.abs(p.lng - AT[1])).toBeLessThan(0.001);
    expect((await backend.sql('select place_id from public.photos'))).toEqual([{ place_id: 'U' + p.id }]);

    const other = await visitor(browser, backend, null);
    await open(other, '#p=U' + p.id);
    await expect.poll(() => backend.log.filter((l) => l.path.endsWith('/user_places')).length).toBeGreaterThan(0);
    expect(await rowIds(other)).not.toContain('U' + p.id);
    await backend.asAdminSql('update public.user_places set approved=true');
    await open(other, '#p=U' + p.id);
    await expect(details(other)).toContainText('Added by a visitor');
    await expect(details(other).getByRole('button', { name: 'Edit details' })).toHaveCount(0);

    await openPlace(page, 'U' + p.id);
    await details(page).getByRole('button', { name: 'Edit details' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit your place' });
    await expect(edit).toBeVisible(); await pastBotTrap(page);
    await edit.getByLabel('Name *').fill('Secret garden two'); await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => backend.log.filter((l) => l.method === 'PATCH').map((l) => l.status + ' ' + (l.error?.message || ''))).toEqual(['200 ']);
    await expect(toast(page)).toContainText('once they are approved');
    await expect(details(page)).toContainText('Secret garden two');
    await open(other); await expect.poll(async () => (await rowIds(other)).includes('U' + p.id)).toBe(false);
    await other.context().close();

    await details(page).getByRole('button', { name: 'Delete place' }).click();
    await details(page).locator('.own').getByRole('button', { name: 'Delete' }).click();
    await expect(toast(page)).toContainText('Place deleted');
    expect(await rowIds(page)).not.toContain('U' + p.id);
    expect((await backend.sql('select 1 from public.user_places union all select 1 from public.photos')).length).toBe(0);
    expect(backend.files.size).toBe(0);
  });
  test('points out places already there; Cancel, Escape and far away', async ({ page, backend }) => {
    await signedIn(page, backend, await backend.user('ann@example.com'));
    await open(page);
    await expect.poll(() => page.evaluate(() => window.LDP_AUTH?.signedIn())).toBe(true);
    await begin(page);
    await bar(page).getByRole('button', { name: 'Cancel' }).click(); await expect(bar(page)).toBeHidden();
    await begin(page); await centre(page, [50.8, -0.1]);
    await bar(page).getByRole('button', { name: 'Next' }).click(); await expect(bar(page)).toContainText('too far from London');
    await page.keyboard.press('Escape'); await expect(bar(page)).toBeHidden();
    await begin(page);
    await centre(page, await page.evaluate(() => { const d = window.DOGMAP.data().find((x) => x.id === 'P009'); return [d.lat, d.lng]; }));
    await bar(page).getByRole('button', { name: 'Next' }).click();
    await expect(form(page)).toContainText('Already on the map nearby');
    await form(page).getByRole('button', { name: 'Camden Square' }).click();
    await expect(form(page)).toBeHidden(); await expect(details(page)).toContainText('Camden Square');
  });
});

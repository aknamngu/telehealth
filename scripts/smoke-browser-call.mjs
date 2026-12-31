// Real Chromium WebRTC pipeline using synthetic cameras and microphones.
// Two independent browser contexts; not two physical devices or networks.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const requireFrontend = createRequire(new URL('../telehealth-frontend/package.json', import.meta.url));
const { chromium } = requireFrontend('playwright');

export async function verifyBrowserCall({ url, patient, doctor, pt, dt, appointmentId }) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    async function open(user, token, mobile) {
      const context = await browser.newContext({
        permissions: ['camera', 'microphone'],
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        isMobile: mobile, hasTouch: mobile,
      });
      await context.addInitScript(({ user, token }) => {
        localStorage.setItem('telehealth_access_token', token);
        localStorage.setItem('telehealth_auth_user', JSON.stringify(user));
      }, { user, token });
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      page.on('pageerror', error => console.error('Browser page error:', error.message));
      await page.goto(url + '/clinic?doc=' + doctor.id + '&appointmentId=' + appointmentId);
      await page.waitForFunction(() => {
        const video = document.querySelector('[data-testid="local-video"]');
        return video?.dataset.roomReady === 'true' && video.videoWidth > 0 && video.srcObject?.getAudioTracks().length === 1;
      }, null, { timeout: 30000 });
      return page;
    }
    const [d, p] = await Promise.all([open(doctor, dt, false), open(patient, pt, true)]);
    async function assertMedia(page) {
      await page.waitForFunction(() => {
        const v = document.querySelector('[data-testid="remote-video"]');
        return v && v.videoWidth > 0 && v.videoHeight > 0 && v.currentTime > 0.2 &&
          v.srcObject?.getVideoTracks().some(t => t.readyState === 'live' && !t.muted) &&
          v.srcObject?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted);
      }, null, { timeout: 45000 });
      const frameTime = await page.getByTestId('remote-video').evaluate(v => v.currentTime);
      await page.waitForFunction(t => document.querySelector('[data-testid="remote-video"]')?.currentTime > t + .2, frameTime);
      assert.equal(await page.getByTestId('local-video').evaluate(v => v.videoWidth > 0), true);
    }
    async function call() {
      await p.getByTestId('start-call').click();
      await d.getByRole('button', { name: 'Tham gia ngay', exact: true }).click();
      await Promise.all([assertMedia(p), assertMedia(d)]);
    }
    await call();
    console.log('Two browser contexts: mobile and desktop, bidirectional moving video and live audio tracks PASS');
    await p.getByRole('button', { name: 'Kết thúc', exact: true }).click();
    await d.getByText('Cuộc gọi đã kết thúc', { exact: true }).waitFor({ state: 'visible' });
    await p.getByRole('button', { name: 'Gọi lại', exact: true }).click();
    await call();
    console.log('Terminate and redial with new peer connections, bidirectional moving video PASS');
  } finally {
    await browser.close();
  }
}

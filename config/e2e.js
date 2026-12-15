/** Staging helpers for automated E2E (set E2E_AUTO_KYC=true on Render). */

function e2eAutoKycEnabled() {
  return process.env.E2E_AUTO_KYC === 'true';
}

function isE2eTestEmail(email) {
  return /^e2e\+[^@]+@example\.com$/i.test(String(email || '').trim());
}

function shouldAutoVerifyKyc(email) {
  return e2eAutoKycEnabled() && isE2eTestEmail(email);
}

function initialPointsForNewUser() {
  const n = parseInt(process.env.INITIAL_POINTS, 10);
  return Number.isFinite(n) ? n : 200;
}

module.exports = {
  e2eAutoKycEnabled,
  isE2eTestEmail,
  shouldAutoVerifyKyc,
  initialPointsForNewUser
};
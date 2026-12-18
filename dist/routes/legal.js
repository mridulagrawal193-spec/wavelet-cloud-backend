"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.legalRouter = void 0;
const express_1 = require("express");
const config_1 = require("../config");
exports.legalRouter = (0, express_1.Router)();
function renderLegalHtml(title, badge, sections) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — ${config_1.config.legal.appName}</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#03070A; color:#F8FAFC; line-height:1.65; padding:24px; }
    .wrap { max-width:740px; margin:0 auto; background:#0A131E; border:1px solid rgba(56,189,248,0.22); border-radius:20px; padding:28px; }
    .badge { display:inline-block; font-size:11px; font-weight:800; color:#38BDF8; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.3); padding:4px 10px; border-radius:999px; letter-spacing:0.8px; }
    h1 { margin:10px 0 6px; font-size:26px; color:#FFFFFF; }
    .meta { color:#94A3B8; font-size:13px; margin-bottom:22px; }
    h2 { font-size:17px; color:#1DB954; margin-top:22px; margin-bottom:8px; }
    p, li { color:#CBD5E1; font-size:14px; }
    a { color:#38BDF8; }
  </style>
</head>
<body>
  <div class="wrap">
    <span class="badge">${badge}</span>
    <h1>${title}</h1>
    <div class="meta">${config_1.config.legal.companyName} • Policy Version ${config_1.config.legal.privacyPolicyVersion} • Effective December 2026</div>
    ${sections
        .map((s) => `<section>
      <h2>${s.heading}</h2>
      <p>${s.body}</p>
    </section>`)
        .join('')}
  </div>
</body>
</html>`;
}
exports.legalRouter.get('/privacy', (_req, res) => {
    res.send(renderLegalHtml('Privacy Policy', 'DPDP ACT 2023 & STORE COMPLIANT', [
        {
            heading: '1. Data We Collect',
            body: 'Wavelet collects only essential account identifiers you provide (display name, phone number or email), encrypted authentication tokens, and your synced playlists, liked songs, and playback preferences.',
        },
        {
            heading: '2. Permissions Usage',
            body: 'Microphone & Speech Recognition are used strictly on-demand when you activate Sing-a-Lyric ID or Voice Search. Camera permission is used only for scanning Wavelet Jam QR codes. Notifications deliver verification alerts and media playback controls.',
        },
        {
            heading: '3. Data Protection & Storage',
            body: 'Passwords are salted and hashed with scrypt. Session tokens (JWT access & refresh tokens) are stored on-device inside hardware-backed KeyStore/Keychain (Android) or Keychain (iOS). We never sell personal data to third-party data brokers.',
        },
        {
            heading: '4. Your Rights (Access, Export & Deletion)',
            body: `Under India DPDP Act 2023 and global store standards, you can export your JSON data or permanently delete your account and cloud library at any time inside Settings > Delete Account, or by emailing <a href="mailto:${config_1.config.legal.privacyEmail}">${config_1.config.legal.privacyEmail}</a>.`,
        },
    ]));
});
exports.legalRouter.get('/terms', (_req, res) => {
    res.send(renderLegalHtml('Terms of Service', 'USER AGREEMENT', [
        {
            heading: '1. Personal Non-Commercial Listening',
            body: 'Wavelet Music provides streaming, lyrics discovery, and synchronized Jam sessions solely for personal, non-commercial listening. Automated scraping, stream extraction, redistribution, or bypassing security controls is strictly prohibited.',
        },
        {
            heading: '2. Accounts & Acceptable Use',
            body: 'You are responsible for maintaining confidentiality of your login credentials. Accounts found abusing API rate limits, forging Jam rooms, or violating copyright law may be suspended.',
        },
        {
            heading: '3. Copyright & Creator Content',
            body: `Wavelet respects intellectual property rights globally and complies with takedown obligations. Rightsholders can send formal notices to <a href="mailto:${config_1.config.legal.dmcaEmail}">${config_1.config.legal.dmcaEmail}</a>.`,
        },
    ]));
});
exports.legalRouter.get('/dmca', (_req, res) => {
    res.send(renderLegalHtml('Copyright & DMCA Takedown Policy', 'RIGHTSHOLDER NOTICE', [
        {
            heading: 'Designated Copyright Agent',
            body: `If you believe any audio, artwork, or lyric asset accessible via Wavelet infringes your copyright, send a written notice containing work identification, proof of ownership, and contact details to <a href="mailto:${config_1.config.legal.dmcaEmail}">${config_1.config.legal.dmcaEmail}</a>. Verified claims are actioned within 24 hours.`,
        },
    ]));
});
exports.legalRouter.get('/api/legal/info', (_req, res) => {
    res.json({
        appName: config_1.config.legal.appName,
        companyName: config_1.config.legal.companyName,
        privacyPolicyVersion: config_1.config.legal.privacyPolicyVersion,
        termsVersion: config_1.config.legal.termsVersion,
        privacyEmail: config_1.config.legal.privacyEmail,
        dmcaEmail: config_1.config.legal.dmcaEmail,
        urls: {
            privacy: '/privacy',
            terms: '/terms',
            dmca: '/dmca',
        },
    });
});

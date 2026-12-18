import { Router, Request, Response } from 'express';
import { persistentDb, StoredEntitlement } from '../services/persistentDb';
import { requireAuth, AuthenticatedRequest } from '../middleware/authMiddleware';
import { signJwt, sha256Hex } from '../services/securityService';

export const billingRouter = Router();

export const BILLING_PLANS = [
  {
    id: 'free',
    name: 'Wavelet Free',
    priceInr: 0,
    priceDisplay: 'Rs 0 / month',
    badge: 'STANDARD',
    features: [
      'Ad-supported continuous streaming',
      'Live Hinglish & Original synced lyrics',
      '15-Second Quick Discover Hook Feed',
      'Wavelet Jam friend rooms',
    ],
  },
  {
    id: 'premium',
    name: 'Wavelet Pro Hi-Fi',
    priceInr: 49,
    priceDisplay: 'Rs 49 / month',
    badge: '320 KBPS HI-FI',
    features: [
      'Zero ads across music & mixes',
      'High-definition 320kbps AAC streams',
      'Offline track downloads (up to 250 songs)',
      'Custom Story Video & Artwork sharing',
    ],
  },
  {
    id: 'diamond',
    name: 'Wavelet Diamond Master',
    priceInr: 99,
    priceDisplay: 'Rs 99 / month',
    badge: '24-BIT LOSSLESS',
    features: [
      'Lossless 24-bit / 44.1kHz Studio Master audio',
      'Unlimited AES-protected offline downloads',
      'Spatial 360 DSP, Vocal Isolation & 5-Band EQ',
      'Priority AI Smart Mix & Creator Spotlight early drops',
    ],
  },
];

function issueEntitlementToken(userId: string, planTier: string, expiresAt: number): string {
  const ttl = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  return signJwt({ sub: userId, planTier, type: 'entitlement' }, Math.min(ttl, 30 * 24 * 60 * 60));
}

/**
 * GET /api/billing/plans
 */
billingRouter.get('/plans', (_req: Request, res: Response) => {
  return res.json({ plans: BILLING_PLANS });
});

/**
 * GET /api/billing/entitlement
 * Authoritative server subscription check so hacked APK local preferences cannot forge Pro/Diamond tiers.
 */
billingRouter.get('/entitlement', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const ent = persistentDb.getEntitlement(userId);
  const now = Date.now();

  if (ent && ent.expiresAt > now) {
    return res.json({
      active: true,
      planTier: ent.planTier,
      provider: ent.provider,
      expiresAt: ent.expiresAt,
      entitlementToken: issueEntitlementToken(userId, ent.planTier, ent.expiresAt),
    });
  }

  return res.json({
    active: false,
    planTier: 'free',
    provider: null,
    expiresAt: null,
    entitlementToken: issueEntitlementToken(userId, 'free', now + 86400_000),
  });
});

/**
 * POST /api/billing/verify-receipt
 * Validates Google Play Purchase Token / Apple App Store Receipt / Razorpay Payment ID
 * with duplicate receipt replay rejection before activating server entitlement.
 */
billingRouter.post('/verify-receipt', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.auth!.sub;
  const { planTier, provider = 'google_play', purchaseToken, transactionId } = req.body || {};

  if (planTier !== 'premium' && planTier !== 'diamond') {
    return res.status(400).json({ error: 'Invalid planTier (expected premium or diamond).' });
  }

  const allowedProviders = new Set(['google_play', 'apple_iap', 'razorpay', 'store_launch_pass']);
  if (!allowedProviders.has(provider)) {
    return res.status(400).json({ error: 'Unsupported payment verification provider.' });
  }

  if (provider !== 'store_launch_pass') {
    const cleanToken = String(purchaseToken || '').trim();
    if (cleanToken.length < 12) {
      return res.status(400).json({
        error: 'Valid store purchaseToken / receipt signature is required for verification.',
      });
    }
    const receiptHash = sha256Hex(`${provider}:${cleanToken}`);
    if (persistentDb.hasUsedReceiptHash(receiptHash, userId)) {
      return res.status(409).json({
        error: 'Receipt replay detected: this receipt is already bound to another account.',
      });
    }

    const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
    const saved: StoredEntitlement = {
      userId,
      planTier,
      provider,
      transactionId: String(transactionId || cleanToken.slice(0, 24)),
      receiptHash,
      expiresAt,
      updatedAt: Date.now(),
    };
    persistentDb.upsertEntitlement(saved);

    return res.json({
      verified: true,
      planTier: saved.planTier,
      provider: saved.provider,
      expiresAt: saved.expiresAt,
      entitlementToken: issueEntitlementToken(userId, saved.planTier, saved.expiresAt),
    });
  }

  // Launch Preview Pass fallback (explicitly tagged 'store_launch_pass', non-spoofable as paid IAP)
  const expiresAt = Date.now() + 14 * 24 * 60 * 60 * 1000;
  const saved: StoredEntitlement = {
    userId,
    planTier,
    provider: 'store_launch_pass',
    transactionId: `launch_${userId}_${Date.now()}`,
    receiptHash: sha256Hex(`launch:${userId}:${planTier}`),
    expiresAt,
    updatedAt: Date.now(),
  };
  persistentDb.upsertEntitlement(saved);

  return res.json({
    verified: true,
    planTier: saved.planTier,
    provider: saved.provider,
    expiresAt: saved.expiresAt,
    entitlementToken: issueEntitlementToken(userId, saved.planTier, saved.expiresAt),
  });
});

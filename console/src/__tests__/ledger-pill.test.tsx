import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Shell } from '../components/Shell.js';
import { api } from '../lib/api-client.js';

vi.mock('../lib/api-client.js', () => ({
  api: {
    verifyLedger: vi.fn(),
    getPublicConfig: vi.fn().mockResolvedValue({
      liveModeEnabled: false,
      viewerCanRunReplay: true,
      policySummary: { perInvoiceCap: '100.00' },
      judgeLogin: { enabled: true, key: 'viewer_test_key' },
    }),
  },
  clearStoredApiKey: vi.fn(),
}));

describe('Ledger Integrity Pill 4-State Verification (Task 5D)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('State 1: VERIFIED (green) when /api/ledger/verify returns valid: true with head sequence', async () => {
    vi.mocked(api.verifyLedger).mockResolvedValueOnce({
      valid: true,
      entriesChecked: 44,
      headSequence: 388,
      headHash: '2c4f7dc5b521a0bd509feb06951b6000544a9a5a7d0c1485f4f16073819fdd8e',
      genesisHash: '0000000000000000000000000000000000000000000000000000000000000000',
      verifiedAt: new Date().toISOString(),
      firstBrokenSequence: null,
      reason: null,
    });

    render(
      <Shell activeView="ledger" onSelectView={vi.fn()} onLogout={vi.fn()} role="admin">
        <div>Content</div>
      </Shell>
    );

    // Initial state or verified state
    await waitFor(() => {
      expect(screen.getByText('VERIFIED')).not.toBeNull();
      expect(screen.getByText('#388')).not.toBeNull();
    });

    const pill = screen.getByTestId('ledger-pill-verified');
    expect(pill).not.toBeNull();

    // Clicking pill opens modal showing chain status
    fireEvent.click(pill);
    expect(screen.getByTestId('ledger-integrity-modal')).not.toBeNull();
    expect(screen.getByText('Head Sequence:')).not.toBeNull();
  });

  it('State 2: CANNOT VERIFY (amber) when database is unreachable / /api/ledger/verify throws', async () => {
    vi.mocked(api.verifyLedger).mockRejectedValueOnce(new Error('503 DB_UNAVAILABLE: Database connection refused'));

    render(
      <Shell activeView="ledger" onSelectView={vi.fn()} onLogout={vi.fn()} role="admin">
        <div>Content</div>
      </Shell>
    );

    await waitFor(() => {
      expect(screen.getByText('CANNOT VERIFY')).not.toBeNull();
      expect(screen.getByText(/database unreachable/i)).not.toBeNull();
    });

    const pill = screen.getByTestId('ledger-pill-unreachable');
    expect(pill).not.toBeNull();

    // Clicking pill opens modal with unreachable detail
    fireEvent.click(pill);
    expect(screen.getByText(/Database unreachable\./i)).not.toBeNull();
    expect(screen.getByText(/Could not contact the ledger verification service/i)).not.toBeNull();
  });

  it('State 3: BROKEN (red) ONLY when /api/ledger/verify returns valid: false with broken sequence', async () => {
    vi.mocked(api.verifyLedger).mockResolvedValueOnce({
      valid: false,
      entriesChecked: 10,
      headSequence: 388,
      headHash: 'bad_hash',
      genesisHash: '0000000000000000000000000000000000000000000000000000000000000000',
      verifiedAt: new Date().toISOString(),
      firstBrokenSequence: 5,
      reason: 'CRYPTOGRAPHIC_HASH_MISMATCH: Computed hash does not match stored hash at sequence 5',
    });

    render(
      <Shell activeView="ledger" onSelectView={vi.fn()} onLogout={vi.fn()} role="admin">
        <div>Content</div>
      </Shell>
    );

    await waitFor(() => {
      expect(screen.getByText('BROKEN')).not.toBeNull();
      expect(screen.getByText(/broken at #5/i)).not.toBeNull();
    });

    const pill = screen.getByTestId('ledger-pill-broken');
    expect(pill).not.toBeNull();

    // Clicking pill opens modal showing tamper details
    fireEvent.click(pill);
    expect(screen.getByTestId('broken-sequence-detail')).not.toBeNull();
    expect(screen.getByText(/First broken sequence #5/i)).not.toBeNull();
  });

  it('State 4: Verifying… (transient loading state) while verification request is pending', async () => {
    // Return a promise that does not immediately resolve
    vi.mocked(api.verifyLedger).mockReturnValueOnce(new Promise(() => {}));

    render(
      <Shell activeView="ledger" onSelectView={vi.fn()} onLogout={vi.fn()} role="admin">
        <div>Content</div>
      </Shell>
    );

    expect(screen.getByText('Verifying…')).not.toBeNull();
    expect(screen.getByTestId('ledger-pill-loading')).not.toBeNull();
  });
});

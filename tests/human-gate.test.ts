import { describe, expect, it } from 'vitest';
import { checkHumanYesGate, isExplicitApprovalMessage } from '@/lib/genie/human-gate';

describe('Genie human-yes gate', () => {
  const preview = {
    confirmationId: 'cfm_abc123',
    totalRupees: 450,
    requiresHighValueConfirmation: false,
    highValueAcknowledged: false,
    shownInTurnIndex: 1,
  };

  it('blocks place_order when no preview was shown', () => {
    const res = checkHumanYesGate({
      pendingPreview: null,
      currentTurnIndex: 2,
      latestUserMessage: 'yes',
      requestedConfirmationId: 'cfm_abc123',
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('HUMAN_YES_REQUIRED');
  });

  it('blocks preview and place in the same turn', () => {
    const res = checkHumanYesGate({
      pendingPreview: preview,
      currentTurnIndex: 1,
      latestUserMessage: 'yes order it',
      requestedConfirmationId: 'cfm_abc123',
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('SAME_TURN_PLACE_BLOCKED');
  });

  it('blocks mismatched confirmation_id', () => {
    const res = checkHumanYesGate({
      pendingPreview: preview,
      currentTurnIndex: 2,
      latestUserMessage: 'yes',
      requestedConfirmationId: 'cfm_wrong',
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('HUMAN_YES_MISMATCH');
  });

  it('allows place_order on next turn with explicit yes', () => {
    const res = checkHumanYesGate({
      pendingPreview: preview,
      currentTurnIndex: 2,
      latestUserMessage: 'Yes, go ahead!',
      requestedConfirmationId: 'cfm_abc123',
    });
    expect(res.allowed).toBe(true);
  });

  it('rejects ambiguous or negative user messages', () => {
    expect(isExplicitApprovalMessage('wait no change it to 2')).toBe(false);
    expect(isExplicitApprovalMessage('what is the ETA?')).toBe(false);
    expect(isExplicitApprovalMessage('Yes, confirm order')).toBe(true);
    expect(isExplicitApprovalMessage('haan')).toBe(true);
  });

  it('requires a second separate yes for high-value orders (> ₹2,000)', () => {
    const highValuePreview = {
      ...preview,
      totalRupees: 2500,
      requiresHighValueConfirmation: true,
      highValueAcknowledged: false,
    };

    const firstYes = checkHumanYesGate({
      pendingPreview: highValuePreview,
      currentTurnIndex: 2,
      latestUserMessage: 'yes',
      requestedConfirmationId: 'cfm_abc123',
    });
    expect(firstYes.allowed).toBe(false);
    expect(firstYes.code).toBe('HIGH_VALUE_SECOND_YES_REQUIRED');

    const secondYes = checkHumanYesGate({
      pendingPreview: { ...highValuePreview, highValueAcknowledged: true },
      currentTurnIndex: 3,
      latestUserMessage: 'yes I confirm the high value order',
      requestedConfirmationId: 'cfm_abc123',
      requestedHighValueFlag: true,
    });
    expect(secondYes.allowed).toBe(true);
  });
});

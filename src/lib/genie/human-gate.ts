/**
 * Code-enforced human-yes gate for Genie.
 *
 * Rule from docs/SPEC.md:
 *   `place_order` is blocked in code unless a preview was shown in an EARLIER turn
 *   and the user's next message (or a Confirm button click) approves that exact preview.
 *   The model cannot preview and place in one turn.
 */

export interface PendingPreviewState {
  confirmationId: string;
  totalRupees: number;
  requiresHighValueConfirmation: boolean;
  /** Number of user approval turns completed (for > ₹2,000, needs 2 separate approvals). */
  highValueAcknowledged: boolean;
  shownInTurnIndex: number;
}

const AFFIRMATIVE_PATTERNS = [
  /^\s*(yes|yep|yeah|yup|sure|ok|okay|confirm|confirmed|go ahead|place it|place order|proceed|do it|book it|order it|haan|ha|theek hai|done)\b/i,
  /\b(yes,?\s*(please|confirm|place|go ahead|proceed))\b/i,
  /\b(confirm\s+(this|the)?\s*order)\b/i,
  /\b(i\s+confirm)\b/i,
];

const NEGATIVE_PATTERNS = [
  /\b(no|nope|nah|cancel|stop|wait|don't|do not|change|swap|remove|instead|hold on)\b/i,
];

export function isExplicitApprovalMessage(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  if (NEGATIVE_PATTERNS.some((re) => re.test(cleaned))) return false;
  return AFFIRMATIVE_PATTERNS.some((re) => re.test(cleaned));
}

export interface GateCheckInput {
  pendingPreview: PendingPreviewState | null;
  currentTurnIndex: number;
  latestUserMessage: string;
  explicitButtonConfirm?: {
    confirmationId: string;
    highValueConfirmed?: boolean;
  };
  requestedConfirmationId: string;
  requestedHighValueFlag?: boolean;
}

export interface GateCheckResult {
  allowed: boolean;
  code?: string;
  reason?: string;
}

/**
 * Evaluates whether Genie is allowed to invoke `place_order` on this turn.
 */
export function checkHumanYesGate(input: GateCheckInput): GateCheckResult {
  const { pendingPreview, currentTurnIndex, latestUserMessage, explicitButtonConfirm } = input;

  if (!pendingPreview) {
    return {
      allowed: false,
      code: 'HUMAN_YES_REQUIRED',
      reason:
        'No order preview has been shown to the user yet. Call preview_order first and end your turn to ask for confirmation.',
    };
  }

  // Must match the exact preview confirmation_id
  if (pendingPreview.confirmationId !== input.requestedConfirmationId) {
    return {
      allowed: false,
      code: 'HUMAN_YES_MISMATCH',
      reason:
        'The requested confirmation_id does not match the preview shown to the user in the previous turn.',
    };
  }

  // NEVER allow preview and place in the same turn
  if (currentTurnIndex <= pendingPreview.shownInTurnIndex) {
    return {
      allowed: false,
      code: 'SAME_TURN_PLACE_BLOCKED',
      reason:
        'Cannot preview and place an order in the same turn. Show the preview and wait for the user to approve in the next turn.',
    };
  }

  // Button click path (explicit UI action)
  if (explicitButtonConfirm) {
    if (explicitButtonConfirm.confirmationId !== pendingPreview.confirmationId) {
      return {
        allowed: false,
        code: 'HUMAN_YES_MISMATCH',
        reason: 'Confirm button click did not match the active preview.',
      };
    }
    if (
      pendingPreview.requiresHighValueConfirmation &&
      !explicitButtonConfirm.highValueConfirmed &&
      !input.requestedHighValueFlag
    ) {
      return {
        allowed: false,
        code: 'HIGH_VALUE_SECOND_YES_REQUIRED',
        reason:
          'Orders over ₹2,000 require a second, separate confirmation from the user.',
      };
    }
    return { allowed: true };
  }

  // Chat text approval path
  if (!isExplicitApprovalMessage(latestUserMessage)) {
    return {
      allowed: false,
      code: 'HUMAN_YES_REQUIRED',
      reason:
        'The user has not explicitly approved the pending preview yet. Ask them clearly to confirm or cancel.',
    };
  }

  // Two-step approval for > ₹2,000
  if (pendingPreview.requiresHighValueConfirmation && !pendingPreview.highValueAcknowledged) {
    return {
      allowed: false,
      code: 'HIGH_VALUE_SECOND_YES_REQUIRED',
      reason: `This order is ₹${pendingPreview.totalRupees} (over ₹2,000). Ask the user for a SECOND, separate confirmation before placing it.`,
    };
  }

  return { allowed: true };
}

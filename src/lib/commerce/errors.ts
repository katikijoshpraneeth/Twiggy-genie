import type { StructuredError } from './types';

export type CommerceErrorCode =
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'RESTAURANT_NOT_FOUND'
  | 'DISH_NOT_FOUND'
  | 'DISH_UNAVAILABLE'
  | 'RESTAURANT_CLOSED'
  | 'CITY_MISMATCH'
  | 'MULTI_RESTAURANT_CART'
  | 'DIET_VIOLATION'
  | 'ALLERGEN_VIOLATION'
  | 'EMPTY_CART'
  | 'BUDGET_EXCEEDED'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_REUSED'
  | 'CONFIRMATION_MISMATCH'
  | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
  | 'CANCEL_NOT_ALLOWED'
  | 'ORDER_NOT_FOUND'
  | 'VALIDATION_ERROR';

export class CommerceError extends Error {
  readonly code: CommerceErrorCode;
  readonly nextStep: string;
  readonly httpStatus: number;

  constructor(
    code: CommerceErrorCode,
    message: string,
    nextStep: string,
    httpStatus = 400
  ) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.nextStep = nextStep;
    this.httpStatus = httpStatus;
  }

  toPayload(): StructuredError {
    return {
      code: this.code,
      message: this.message,
      next_step: this.nextStep,
    };
  }
}

export function isCommerceError(err: unknown): err is CommerceError {
  return err instanceof CommerceError;
}

export function toErrorPayload(err: unknown): StructuredError {
  if (isCommerceError(err)) {
    return err.toPayload();
  }
  return {
    code: 'VALIDATION_ERROR',
    message: err instanceof Error ? err.message : 'Unexpected error occurred.',
    next_step: 'Verify your inputs and try again.',
  };
}

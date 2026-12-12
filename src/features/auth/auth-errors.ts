import { isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";

// What can go wrong when signing in or creating an account, as the names the
// screens translate. The server's own messages are in English and are never shown.
export type AuthErrorCode =
  | "offline"
  | "invalidCredentials"
  | "emailTaken"
  | "invalidEmail"
  | "weakPassword"
  | "emailNotConfirmed"
  | "tooManyAttempts"
  | "unknown";

const codeFromServer: Partial<Record<string, AuthErrorCode>> = {
  invalid_credentials: "invalidCredentials",
  user_already_exists: "emailTaken",
  email_exists: "emailTaken",
  email_address_invalid: "invalidEmail",
  // The server could not read the request. With a password given, as the
  // screens make sure, what it cannot read is the email.
  validation_failed: "invalidEmail",
  weak_password: "weakPassword",
  email_not_confirmed: "emailNotConfirmed",
  over_request_rate_limit: "tooManyAttempts",
  over_email_send_rate_limit: "tooManyAttempts",
};

export function toAuthErrorCode(error: unknown): AuthErrorCode {
  // The request did not reach the server, or the server did not answer.
  if (isAuthRetryableFetchError(error)) {
    return "offline";
  }
  if (isAuthError(error) && error.code) {
    return codeFromServer[error.code] ?? "unknown";
  }
  return "unknown";
}

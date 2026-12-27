export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export const errors = {
  invalidRequest: (message = 'The request is invalid.') =>
    new AppError(400, 'INVALID_REQUEST', message),
  unauthorized: () =>
    new AppError(401, 'UNAUTHORIZED', 'Missing or invalid management credential.'),
  invalidCredentials: () => new AppError(401, 'INVALID_CREDENTIALS', 'Wrong e-mail or password.'),
  signInRequired: () => new AppError(401, 'UNAUTHORIZED', 'Sign in to continue.'),
  registrationClosed: () =>
    new AppError(403, 'REGISTRATION_CLOSED', 'Registration is by invitation.'),
  forbidden: () => new AppError(403, 'FORBIDDEN', 'Your role does not allow this.'),
  workspaceNotFound: () => new AppError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.'),
  memberNotFound: () => new AppError(404, 'MEMBER_NOT_FOUND', 'Member not found.'),
  inviteInvalid: () =>
    new AppError(404, 'INVITE_INVALID', 'This invitation is not valid. Ask for a new one.'),
  apiKeyInvalid: () =>
    new AppError(404, 'API_KEY_INVALID', 'This API key does not exist or is already revoked.'),
  shareInvalid: () =>
    new AppError(404, 'SHARE_NOT_FOUND', 'This share link does not exist or is no longer valid.'),
  lastOwner: () =>
    new AppError(
      409,
      'LAST_OWNER',
      'A workspace needs at least one owner. Make someone else an owner first.',
    ),
  alreadyMember: () => new AppError(409, 'ALREADY_MEMBER', 'You already belong to this workspace.'),
  emailTaken: () =>
    new AppError(
      409,
      'EMAIL_TAKEN',
      'An account with this e-mail already exists. Sign in and accept the invitation instead.',
    ),
  binNotFound: () => new AppError(404, 'BIN_NOT_FOUND', 'Bin not found.'),
  requestNotFound: () => new AppError(404, 'REQUEST_NOT_FOUND', 'Request not found.'),
  binExpired: () => new AppError(410, 'BIN_EXPIRED', 'This bin has expired.'),
  binDeleted: () => new AppError(410, 'BIN_DELETED', 'This bin has been deleted.'),
  payloadTooLarge: () =>
    new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body exceeds the configured size limit.'),
  headersTooLarge: () =>
    new AppError(431, 'HEADERS_TOO_LARGE', 'The request headers exceed the configured limit.'),
  rateLimited: (retryAfterSeconds: number) =>
    new AppError(
      429,
      'RATE_LIMITED',
      'Too many requests. Slow down and retry later.',
      retryAfterSeconds,
    ),
  internal: () => new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'),
};

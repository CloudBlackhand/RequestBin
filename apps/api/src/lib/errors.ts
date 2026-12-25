export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const errors = {
  invalidRequest: (message = 'The request is invalid.') =>
    new AppError(400, 'INVALID_REQUEST', message),
  unauthorized: () =>
    new AppError(401, 'UNAUTHORIZED', 'Missing or invalid management credential.'),
  binNotFound: () => new AppError(404, 'BIN_NOT_FOUND', 'Bin not found.'),
  requestNotFound: () => new AppError(404, 'REQUEST_NOT_FOUND', 'Request not found.'),
  binExpired: () => new AppError(410, 'BIN_EXPIRED', 'This bin has expired.'),
  binDeleted: () => new AppError(410, 'BIN_DELETED', 'This bin has been deleted.'),
  payloadTooLarge: () =>
    new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body exceeds the configured size limit.'),
  headersTooLarge: () =>
    new AppError(431, 'HEADERS_TOO_LARGE', 'The request headers exceed the configured limit.'),
  internal: () => new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'),
};

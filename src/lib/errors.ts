export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'HttpError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BadRequestError extends HttpError {
  constructor(code = 'BAD_REQUEST', message = 'Bad request', details?: unknown) {
    super(400, code, message, details);
  }
}

export class UnauthorizedError extends HttpError {
  constructor(code = 'UNAUTHORIZED', message = 'Unauthorized', details?: unknown) {
    super(401, code, message, details);
  }
}

export class ForbiddenError extends HttpError {
  constructor(code = 'FORBIDDEN', message = 'Forbidden', details?: unknown) {
    super(403, code, message, details);
  }
}

export class NotFoundError extends HttpError {
  constructor(code = 'NOT_FOUND', message = 'Resource not found', details?: unknown) {
    super(404, code, message, details);
  }
}

export class ConflictError extends HttpError {
  constructor(code = 'CONFLICT', message = 'Conflict', details?: unknown) {
    super(409, code, message, details);
  }
}

export class UnprocessableEntityError extends HttpError {
  constructor(code = 'UNPROCESSABLE_ENTITY', message = 'Unprocessable entity', details?: unknown) {
    super(422, code, message, details);
  }
}

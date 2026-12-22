type ErrorName =
  | 'BadRequest'
  | 'Unauthorized'
  | 'Forbidden'
  | 'NotFound'
  | 'Conflict'
  | 'TooManyRequests';

export default class ApiError extends Error {
  #name: ErrorName;

  constructor(name: ErrorName, message: string) {
    super(message);
    this.#name = name;
  }

  public get name(): ErrorName {
    return this.#name;
  }

  public get status(): number {
    switch (this.#name) {
      case 'BadRequest':
        return 400;
      case 'Unauthorized':
        return 401;
      case 'Forbidden':
        return 403;
      case 'NotFound':
        return 404;
      case 'Conflict':
        return 409;
      case 'TooManyRequests':
        return 429;
    }
  }
}

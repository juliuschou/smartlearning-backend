export class ActivityNotFoundError extends Error {
  constructor() {
    super('Activity not found in the caller hosting scope.');
    this.name = ActivityNotFoundError.name;
  }
}

export class ActivityStateConflictError extends Error {
  constructor() {
    super('The activity state does not allow this operation.');
    this.name = ActivityStateConflictError.name;
  }
}

export class ActivityIdempotencyConflictError extends Error {
  constructor() {
    super(
      'The idempotency key was already used for a different activity request.',
    );
    this.name = ActivityIdempotencyConflictError.name;
  }
}

export class ActivityValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = ActivityValidationError.name;
  }
}

export class ActivityQuestionSetNotFoundError extends Error {
  constructor() {
    super('Question bank not found in the caller ownership scope.');
    this.name = ActivityQuestionSetNotFoundError.name;
  }
}

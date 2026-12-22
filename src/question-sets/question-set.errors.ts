export class QuestionSetNotFoundError extends Error {
  constructor() {
    super('Question set not found within the caller ownership scope.');
  }
}

export class QuestionNotFoundError extends Error {
  constructor() {
    super('Question not found within the caller ownership scope.');
  }
}

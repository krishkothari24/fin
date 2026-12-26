// Only pure finance services are bundled. Dependencies are constructed explicitly.
export const Injectable = () => () => {};
export const Optional = Injectable;
export class InputError extends Error {}
export class BadRequestException extends InputError {}
export class NotFoundException extends InputError {}
export class ConflictException extends InputError {}

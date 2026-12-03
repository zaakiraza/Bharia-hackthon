import { HttpError } from '../../lib/errors.js';
export const unprocessable = (message) => new HttpError(422, 'unprocessable', message);

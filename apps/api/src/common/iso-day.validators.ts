import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { isIsoDay } from './calendar-date';

/** Dia de calendário `AAAA-MM-DD` válido. */
export function IsIsoDay(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isIsoDay',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} deve ser uma data no formato AAAA-MM-DD`, ...options },
      validator: { validate: (value: unknown) => isIsoDay(value) },
    });
}

/** O dia não pode ser anterior ao dia do campo `property` (quando os dois vierem). */
export function IsNotBeforeDay(property: string, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isNotBeforeDay',
      target: object.constructor,
      propertyName,
      constraints: [property],
      options: { message: `${propertyName} não pode ser anterior a ${property}`, ...options },
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const other = (args.object as Record<string, unknown>)[property];
          if (!isIsoDay(value) || !isIsoDay(other)) return true;
          return value >= other;
        },
      },
    });
}

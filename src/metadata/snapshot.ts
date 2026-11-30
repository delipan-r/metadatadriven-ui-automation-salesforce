/** Metadata contracts for detailed scenario validation and names-only app inventory; neither is an execution plan. */
import { z } from 'zod';

/** Salesforce identifier syntax accepted for object and field API names. */
export const apiName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/);
const label = z.string().min(1);
const field = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), label }),
  z.strictObject({ type: z.literal('picklist'), label, values: z.array(z.string()).min(1) }),
  z.strictObject({ type: z.literal('lookup'), label, targets: z.array(apiName).min(1) })
]);

/** Version 1 detailed metadata: context, record type and supported create fields for each object. */
export const snapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  context: z.strictObject({ org: label, principal: label, locale: label }),
  objects: z.record(apiName, z.strictObject({
    recordType: label, createFields: z.record(apiName, field)
  }))
});

/** Validated detailed metadata used by discovery and preflight. */
export type Snapshot = z.infer<typeof snapshotSchema>;

/** Version 2 inventory: context and object names only; membership does not establish field access. */
export const inventorySchema = z.strictObject({
  schemaVersion: z.literal(2), context: snapshotSchema.shape.context, objects: z.array(apiName).min(1)
});
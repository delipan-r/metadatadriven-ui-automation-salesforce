/** Adapts a Salesforce CLI authorization to the read-only API used by scenario discovery. */
import { Org } from '@salesforce/core';
import { z } from 'zod';
import type { MetadataReader } from './discover.ts';

/** Maps recognized authentication failures to reauthorization guidance without exposing the raw API response. */
function requestError(error: unknown, alias: string, operation: string, fallback: string) {
  const details = error as { errorCode?: unknown; code?: unknown; name?: unknown; message?: unknown } | null;
  const codes = [details?.errorCode, details?.code, details?.name, details?.message, error];
  const authCode = codes.find(value => value === 'Bad_OAuth_Token' || value === 'INVALID_SESSION_ID');
  if (authCode) return new Error(`Salesforce authentication failed for ${alias} while ${operation} (${authCode}). Reauthorize this alias with the intended Salesforce user and retry. No local plan was updated.`);
  return new Error(fallback);
}

/** Opens the connection for the supplied alias and returns identity, Describe and record-type picklist readers. */
export async function salesforceReader(alias: string): Promise<MetadataReader> {
  const connection = await Org.create({ aliasOrUsername: alias }).then(org => org.getConnection()).catch(error => {
    throw requestError(error, alias, 'opening the connection', `Cannot open Salesforce connection for ${alias}: check the alias and CLI authorization.`);
  });
  const base = `/services/data/v${connection.version}`;
  return {
    async identity() {
      const result = z.object({ organization_id: z.string(), user_id: z.string(), locale: z.string() }).parse(
        await connection.request('/services/oauth2/userinfo').catch(error => {
          throw requestError(error, alias, 'reading user identity', `Cannot read Salesforce user identity for ${alias}: check CLI authorization and API access.`);
        })
      );
      return { org: result.organization_id, principal: result.user_id, locale: result.locale };
    },
    async describe(object) {
      try {
        return await connection.sobject(object).describe();
      } catch (error) {
        throw requestError(error, alias, `describing ${object}`, `Cannot describe ${object}: verify its API name, org authorization and object permissions`);
      }
    },
    async picklist(object, recordTypeId, field) {
      try {
        const result = z.object({ values: z.array(z.object({ value: z.string() })) }).parse(
          await connection.request(`${base}/ui-api/object-info/${encodeURIComponent(object)}/picklist-values/${encodeURIComponent(recordTypeId)}/${encodeURIComponent(field)}`)
        );
        return result.values.map(entry => entry.value);
      } catch (error) {
        throw requestError(error, alias, `reading picklist ${object}.${field}`, `Cannot read UI API picklist values for ${object}.${field} and record type ${recordTypeId}`);
      }
    }
  };
}
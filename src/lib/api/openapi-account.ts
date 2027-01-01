import { AUTH_SECURITY, EXTERNAL_PASSWORD_REFUSAL, AUTHENTICATION_BUSY_RESPONSE, DERIVATION_ADMISSION } from "./openapi-auth";
import { ERROR_RESPONSE, jsonOk, op, pathParam } from "./openapi-helpers";
import { LOCAL_ADD, LOCAL_DELETE, LOCAL_READ, LOCAL_REPLACE } from "./operation-mcp";
import { READ_ONLY, resource, writes } from "./operation-metadata";
import { listedSubject } from "./confirmation-subjects";

const privacy = "Cookie or bearer authentication is required. Cookie mutations require the same trusted Origin. Responses, including refusals, are private, no-store. ";
const errors = { "400": ERROR_RESPONSE, "401": ERROR_RESPONSE, "403": ERROR_RESPONSE, "503": ERROR_RESPONSE };
const body = (properties: Record<string, unknown>, required = Object.keys(properties), extra = {}) => ({
  "x-byte-limit": 65_536, required: true, content: { "application/json": { schema: { type: "object", additionalProperties: false, properties, required, ...extra } } },
});
const currentPassword = { type: "string", writeOnly: true, description: "Your current password." };
const CHECK_ALLOWANCE = "Current-password checks on password and email changes share one allowance per account, apart from sign-in accounting: the Failed sign-ins per account count (security.failedPerAccount, five by default) within a fixed fifteen minutes. Missing or incorrect current passwords count; busy refusals, failing password work and a caller who leaves before the check starts do not; a caller who leaves after it starts keeps that place taken until the window ends. Concurrent checks never exceed what is left. Past the count, checks return rate_limited with Retry-After, retryAfter seconds and retryAt (ISO timestamp) before any password work. A correct current password clears this count and leaves sign-in's untouched; a sign-in clears only its own. ";
const CHECK_LIMITED_RESPONSE = { ...ERROR_RESPONSE, description: "rate_limited: too many wrong current passwords for this account within the window.",
  headers: { "Retry-After": { description: "Seconds until another check is permitted.", schema: { type: "integer", minimum: 1 } } } };
const ownSubject = { path: "/api/account", argument: "", name: "account.name" };
export const ACCOUNT_PATHS = {
  "/api/account": {
    get: { ...op({ summary: "Read your account", description: privacy + "Returns only the authenticated account's profile. No password or credential material is returned.",
      tag: "Accounts", tool: "get_account", effects: READ_ONLY, mcp: LOCAL_READ, display: { verb: "Read your account" },
      responses: { "200": jsonOk("#/components/schemas/AccountSession"), ...errors } }), security: AUTH_SECURITY },
    patch: { ...op({ summary: "Update your account", description: DERIVATION_ADMISSION + privacy + "Changes only your own name or email. In external sign-in mode, an email patch returns 403 external_sign_in_only; name changes remain available. An email change requires currentPassword and replaces the sign-in email. Duplicate emails return email_taken, regardless of case or surrounding whitespace. Missing or incorrect current passwords return current_password_required. " + CHECK_ALLOWANCE + "The complete patch is validated before any write; account identity, role and status cannot be submitted.",
      tag: "Accounts", tool: "update_account", effects: writes(resource("accounts")), mcp: LOCAL_REPLACE, display: { verb: "Updated your account" },
      requestBody: body({ name: { type: "string", minLength: 1, maxLength: 80 }, email: { type: "string" }, currentPassword }, [], { anyOf: [{ required: ["name"] }, { required: ["email"] }] }),
      responses: { "200": jsonOk("#/components/schemas/AccountSession"), ...errors, "429": CHECK_LIMITED_RESPONSE, "503": AUTHENTICATION_BUSY_RESPONSE, "409": ERROR_RESPONSE } }), security: AUTH_SECURITY },
  },
  "/api/account/password": { post: { ...op({ summary: "Change your password", description: EXTERNAL_PASSWORD_REFUSAL + DERIVATION_ADMISSION + privacy + "Requires currentPassword. The new password needs at least eight characters and cannot be very common; no character classes are required. Wrong current passwords return current_password_required; weak new passwords return weak_password. " + CHECK_ALLOWANCE + "Keeps the calling browser session, ends your other sessions and leaves API tokens valid. A bearer caller has no browser session to preserve.",
    tag: "Accounts", tool: "change_password", effects: writes(resource("accounts")), mcp: LOCAL_REPLACE, display: { verb: "Changed your password" }, confirm: true,
    confirmation: { target: "Change your password?", button: "Change password", consequence: "Your other browser sessions will end. API tokens stay valid.", subject: ownSubject },
    requestBody: body({ currentPassword, password: { type: "string", minLength: 8, writeOnly: true } }),
    responses: { "200": jsonOk("#/components/schemas/PasswordChanged"), ...errors, "429": CHECK_LIMITED_RESPONSE, "503": AUTHENTICATION_BUSY_RESPONSE } }), security: AUTH_SECURITY } },
  "/api/account/tokens": {
    get: { ...op({ summary: "List your API tokens", description: privacy + "Lists only your own tokens, including revoked and expired ones, each with when it expires. Secrets and hashes are never returned.",
      tag: "Accounts", tool: "list_api_tokens", effects: READ_ONLY, mcp: LOCAL_READ, display: { verb: "Read your API tokens" },
      responses: { "200": jsonOk("#/components/schemas/ApiTokens"), ...errors } }), security: AUTH_SECURITY },
    post: { ...op({ summary: "Create an API token", description: privacy + "Creates a named API/MCP token for your own account. The secret is returned only on creation. It records the current sign-out and door generations and returns token_outdated after either generation rises. It authenticates with your current account permissions and is refused while the account is deactivated. It lasts as long as the instance's rule for new tokens said at its creation, or never expires; expiresAt says when, a later change of the rule moves no token's expiry, and once it passes the token is refused with token_expired.",
      tag: "Accounts", tool: "create_api_token", effects: writes(resource("accounts")), mcp: LOCAL_ADD, display: { verb: "Created an API token" }, confirm: true,
      confirmation: { target: "Create an API token for your account?", button: "Create token", consequence: "The token grants your current permissions until it is revoked or expires, or the account is deactivated.", subject: ownSubject },
      requestBody: body({ name: { type: "string", minLength: 1 } }),
      responses: { "201": jsonOk("#/components/schemas/CreatedApiToken"), ...errors } }), security: AUTH_SECURITY },
  },
  "/api/account/tokens/{id}": { delete: { ...op({ summary: "Revoke your API token", description: privacy + "Permanently refuses this token on later requests. Only your own tokens can be revoked; unknown or other-account IDs return not_found without changes. Repeated revocation is harmless.",
    tag: "Accounts", storage: "recovery", tool: "revoke_api_token", effects: writes(resource("accounts")), mcp: LOCAL_DELETE, display: { verb: "Revoked an API token" }, confirm: true,
    confirmation: { target: "Revoke {target}?", button: "Revoke token", consequence: "Clients using this token will lose access.", subject: listedSubject("/api/account/tokens", "tokens") },
    parameters: [pathParam("id", "Your token's ID, never its secret.")],
    responses: { "200": jsonOk("#/components/schemas/TokenRevoked"), ...errors, "404": ERROR_RESPONSE } }), security: AUTH_SECURITY } },
};
const tokenProperties = { id: { type: "string" }, name: { type: "string" }, createdAt: { type: "string" }, lastUsedAt: { type: ["string", "null"] }, revokedAt: { type: ["string", "null"] },
  expiresAt: { type: ["string", "null"], description: "When the token stops working; null when it never expires. An expired token is refused with token_expired and stays listed until revoked." } };
export const ACCOUNT_SCHEMAS = {
  ApiToken: { type: "object", additionalProperties: false, properties: tokenProperties, required: Object.keys(tokenProperties) },
  CreatedApiToken: { type: "object", additionalProperties: false, properties: { ...tokenProperties, secret: { type: "string", description: "Disclosed once. Store it securely before leaving this response." } }, required: [...Object.keys(tokenProperties), "secret"] },
  ApiTokens: { type: "object", additionalProperties: false, properties: { tokens: { type: "array", items: { $ref: "#/components/schemas/ApiToken" } } }, required: ["tokens"] },
  PasswordChanged: { type: "object", additionalProperties: false, properties: { changed: { type: "boolean", const: true } }, required: ["changed"] },
  TokenRevoked: { type: "object", additionalProperties: false, properties: { revoked: { type: "boolean", const: true } }, required: ["revoked"] },
};

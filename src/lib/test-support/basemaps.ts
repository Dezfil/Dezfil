/** One value of each kind the server cannot use as the built-in basemaps'
 * host, by what is wrong with it. Each carries `SEEDED` where it holds text
 * of its own, so a test can hold that no answer shows any part of it. */
export const UNUSABLE_BUILT_IN_HOSTS: readonly (readonly [string, string])[] = [
  ["text that is no web address", "SEEDED maps"],
  ["a user name", "https://SEEDED-user@seeded.example"],
  ["a password and no user name", "https://:SEEDED-password@seeded.example"],
  ["a query", "https://seeded.example/maps?key=SEEDED-key"],
  ["a fragment", "https://seeded.example/maps#SEEDED-part"],
  ["another scheme", "ftp://seeded.example/SEEDED-folder"],
];

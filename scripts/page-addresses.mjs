/** Every page of the app, a parameter filled in with `fixture`. A page is in one of the two lists: the unit
 * suite holds them against the page files, so a new page fails there until it is put in one. */

/** A caller without a sign-in is sent to the way in from each of these. The gate journey asks a running instance for all of them. */
export const PRIVATE_PAGES = [
  '/', '/maps', '/maps/fixture', '/data', '/tables/fixture', '/sql', '/projects', '/projects/fixture',
  '/workflows', '/workflows/fixture', '/connections', '/connections/new', '/connections/fixture',
  '/templates', '/templates/fixture', '/users', '/settings', '/settings/fixture', '/developer',
  // What the server draws its images from: its own browser comes with a credential.
  '/render', '/render/check', '/render/fixture', '/render/fixture/fixture', '/render/table/fixture',
];

/** The ways in, and a published map as its reader opens it. */
export const OPEN_PAGES = ['/setup', '/sign-in', '/accept', '/arrive', '/v', '/v/paused', '/v/fixture', '/v/fixture/fixture'];

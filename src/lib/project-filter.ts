/**
 * The two words a list's `project` filter takes in place of a project's id,
 * the same in the API and in the address of a list page. Neither is ever a
 * project: the server makes every project's id, and none looks like a word.
 */

/** One's own work that is in no project. */
export const NO_PROJECT = "none";

/** One's own work in a project one cannot open, such as one that one has
 * left. Only what is one's own answers, each as the whole list has it, so
 * nothing is said of that project that its owner was not told before. */
export const UNREACHED_PROJECT = "unreached";

/** Whether the filter names a project, whose reach has to be checked. */
export const namesProject = (filter: string | undefined): filter is string =>
  filter !== undefined && filter !== NO_PROJECT && filter !== UNREACHED_PROJECT;

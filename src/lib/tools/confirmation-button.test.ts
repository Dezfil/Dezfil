import { describe, expect, it } from "vitest";
import { buildTools } from "./tools";

/**
 * The button that approves an action says what it does. The words stand here
 * by hand, by the operation they belong to: read from the declarations they
 * could not disagree with them.
 */
const WORDS: Record<string, readonly string[]> = {
  "Publish map": ["publish_map"], "Unpublish map": ["unpublish_map"], "Delete map": ["delete_map"],
  "Use style": ["update_map"],
  "Delete layer": ["delete_layer"],
  "Revoke link": ["revoke_inactive_publication"],
  "Make owner": ["transfer_map", "transfer_workflow", "transfer_project"],
  "Delete table": ["delete_table"], "Clear geometry": ["clear_table_geometry"], "Import file": ["import_table_from_url"],
  "Add connection": ["create_postgis_connection"], "Change connection": ["update_postgis_connection"], "Delete connection": ["delete_postgis_connection"],
  "Run workflow": ["run_recipe"], "Delete workflow": ["delete_recipe"], "Remove node": ["remove_recipe_step"],
  "Delete project": ["delete_project"], "Leave project": ["leave_project"], "Remove person": ["remove_project_person"],
  "Take out": ["update_project_members"], "Create project": ["create_project"],
  "Change access": ["set_project_person", "update_user_access"],
  "Download template": ["fetch_template"], "Make a copy": ["copy_template"], "Remove downloads": ["remove_template_downloads"],
  "Add style": ["add_basemap_style"], "Check style": ["inspect_basemap_style"], "Change style": ["set_basemap_style_offered"], "Remove style": ["remove_basemap_style"],
  "Delete palette": ["delete_palette"],
  "Invite user": ["invite_user"], "Issue link": ["issue_user_sign_in_link"], "Remove picture": ["remove_user_picture"],
  "Delete account": ["delete_user"], "Finish deleting": ["finish_user_deletion"],
  "Change password": ["change_password"], "Create token": ["create_api_token"], "Revoke token": ["revoke_api_token"],
  "Change settings": ["update_instance_settings"], "Clear answers": ["clear_service_caches"],
  "Send request": ["test_service"], "Test part": ["test_part"], "Read folder": ["read_storage"],
  "Sign everyone out": ["sign_everyone_out"],
  "Remove key": ["remove_assistant_key"],
};

describe("the word on the button that approves an action", () => {
  const asking = buildTools().filter((tool) => tool.confirm || tool.confirmWhen);
  it("is declared by each of the 48 operations that ask, as written here", () => {
    const declared = Object.fromEntries(asking.map((tool) => [tool.name, tool.confirmation?.button]));
    const written = Object.fromEntries(Object.entries(WORDS).flatMap(([word, names]) => names.map((name) => [name, word])));
    expect(declared).toEqual(written);
    expect(asking).toHaveLength(48);
  });
  it("is never a word for any action, and is short enough for a button", () => {
    for (const tool of asking) {
      expect(tool.confirmation!.button, tool.name).not.toMatch(/^(confirm|ok|yes|continue)$/i);
      expect(tool.confirmation!.button.length, tool.name).toBeLessThanOrEqual(18);
    }
  });
});

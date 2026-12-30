import { PERMISSIONS } from "@/lib/api/reference-intro";
import styles from "./PermissionTable.module.css";

/** Who may do what with a map, a workflow or a dataset, on one look. */
export function PermissionTable() {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">Who may do what</th>
          <th scope="col">Viewer</th>
          <th scope="col">Editor</th>
          <th scope="col">Owner</th>
        </tr>
      </thead>
      <tbody>
        {PERMISSIONS.map((row) => (
          <tr key={row.act}>
            <th scope="row">{row.act}</th>
            <Answer yes={row.viewer} />
            <Answer yes={row.editor} />
            <Answer yes={row.owner} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Answer({ yes }: { yes: boolean }) {
  return <td data-no={!yes || undefined}>{yes ? "Yes" : "No"}</td>;
}

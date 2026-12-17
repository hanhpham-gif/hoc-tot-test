import { deleteDrive } from "./drive.js";
import { externalFetch } from "./files.js";
export async function cleanExpiredUploads(env) {
  const cutoff = Date.now() / 1000;
  // Never delete a Drive file that is already referenced by pc_files.
  await env.DB.prepare(
    "DELETE FROM pc_uploads WHERE expires_at<? AND EXISTS(SELECT 1 FROM pc_files WHERE drive_id=pc_uploads.drive_id)",
  )
    .bind(cutoff)
    .run();
  const rows = (
    await env.DB.prepare(
      "SELECT id,drive_id FROM pc_uploads WHERE expires_at<? AND NOT EXISTS(SELECT 1 FROM pc_files WHERE drive_id=pc_uploads.drive_id) LIMIT 10",
    )
      .bind(cutoff)
      .all()
  ).results;
  for (const row of rows) {
    await deleteDrive(env, row.drive_id, externalFetch({ env }));
    await env.DB.prepare("DELETE FROM pc_uploads WHERE id=? AND expires_at<?")
      .bind(row.id, cutoff)
      .run();
  }
}

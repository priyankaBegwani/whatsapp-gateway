# Private asset inventory

Suggested local filenames. See private key format below. Missing means no verified R2 upload in this checkout.

| Library    | ID        | Required keys                                                                                             | R2      |
| ---------- | --------- | --------------------------------------------------------------------------------------------------------- | ------- |
| character  | vivek     | vivek/preview.jpg, vivek/sheet.jpg, vivek/front.jpg, vivek/side.jpg, vivek/back.jpg, vivek/full.jpg       | Missing |
| character  | arjun     | arjun/preview.jpg, arjun/sheet.jpg, arjun/front.jpg, arjun/side.jpg, arjun/back.jpg, arjun/full.jpg       | Missing |
| character  | kabir     | kabir/preview.jpg, kabir/sheet.jpg, kabir/front.jpg, kabir/side.jpg, kabir/back.jpg, kabir/full.jpg       | Missing |
| character  | aditya    | aditya/preview.jpg, aditya/sheet.jpg, aditya/front.jpg, aditya/side.jpg, aditya/back.jpg, aditya/full.jpg | Missing |
| background | beige     | beige/preview.jpg, beige/reference.jpg                                                                    | Missing |
| background | white     | white/preview.jpg, white/reference.jpg                                                                    | Missing |
| background | grey      | grey/preview.jpg, grey/reference.jpg                                                                      | Missing |
| background | dark      | dark/preview.jpg, dark/reference.jpg                                                                      | Missing |
| background | palace    | palace/preview.jpg, palace/reference.jpg                                                                  | Missing |
| background | modern    | modern/preview.jpg, modern/reference.jpg                                                                  | Missing |
| background | garden    | garden/preview.jpg, garden/reference.jpg                                                                  | Missing |
| background | pastel    | pastel/preview.jpg, pastel/reference.jpg                                                                  | Missing |
| background | festive   | festive/preview.jpg, festive/reference.jpg                                                                | Missing |
| pose       | front     | front/preview.jpg, front/reference.jpg                                                                    | Missing |
| pose       | quarter   | quarter/preview.jpg, quarter/reference.jpg                                                                | Missing |
| pose       | back      | back/preview.jpg, back/reference.jpg                                                                      | Missing |
| pose       | upper     | upper/preview.jpg, upper/reference.jpg                                                                    | Missing |
| pose       | detail    | detail/preview.jpg, detail/reference.jpg                                                                  | Missing |
| pose       | collar    | collar/preview.jpg, collar/reference.jpg                                                                  | Missing |
| pose       | seat      | seat/preview.jpg, seat/reference.jpg                                                                      | Missing |
| pose       | walk      | walk/preview.jpg, walk/reference.jpg                                                                      | Missing |
| pose       | side      | side/preview.jpg, side/reference.jpg                                                                      | Missing |
| pose       | life      | life/preview.jpg, life/reference.jpg                                                                      | Missing |
| style      | classic   | classic/preview.jpg                                                                                       | Missing |
| style      | shop      | shop/preview.jpg                                                                                          | Missing |
| style      | royal     | royal/preview.jpg                                                                                         | Missing |
| style      | urban     | urban/preview.jpg                                                                                         | Missing |
| style      | luxury    | luxury/preview.jpg                                                                                        | Missing |
| style      | festival  | festival/preview.jpg                                                                                      | Missing |
| package    | basic     |                                                                                                           | Missing |
| package    | standard  |                                                                                                           | Missing |
| package    | complete  |                                                                                                           | Missing |
| output     | wholesale | wholesale/preview.jpg                                                                                     | Missing |
| output     | website   | website/preview.jpg                                                                                       | Missing |
| output     | share     | share/preview.jpg                                                                                         | Missing |
| output     | post      | post/preview.jpg                                                                                          | Missing |
| output     | status    | status/preview.jpg                                                                                        | Missing |
| output     | pdf       | pdf/preview.jpg                                                                                           | Missing |
| gallery    | pair      | pair/preview.jpg                                                                                          | Missing |
| gallery    | people    | people/preview.jpg                                                                                        | Missing |
| sample     | kurta     | kurta/preview.jpg, kurta/result.jpg                                                                       | Missing |
| sample     | sherwani  | sherwani/preview.jpg, sherwani/result.jpg                                                                 | Missing |

## Preparation

Inventory filenames are recommended local JPEG names. Private keys are tenant UUID / option ID / SHA-256 of original bytes / role.ext. Actual extensions follow decoded format. Use separate objects for previews and full references. Use empty environments for background references, approved portraits for cards, and a single verified matched composite for the before-and-after card. Gallery style cards can share style previews. Never imply that an unrelated sample depicts a customer upload.

Local sources under the parent workspace's resources directory include vivek-model-01/vivek-character-sheet.webp (sheet), vivek-full-body-front-plate.webp (full), pose sheets 01–04, 05–08 and 09–12, two face references, and studio-warm-grey.png (candidate grey reference). The sheet, full plate and grey file passed local decoding. No R2 objects were checked. Review rights, identity and image content. Supply distinct approved front, side, back and portrait files before enabling Vivek. All six approved roles are required per character. Missing character references keep that character out of the menu. Styles require their configured character, background and poses.

Run from the gateway with Node 26. The first command only validates locally.

```sh
node --import tsx scripts/library.ts vivek sheet ../../resources/vivek-model-01/vivek-character-sheet.webp
node --import tsx scripts/library.ts classic preview /approved/classic/preview.jpg
```

For an authorized upload, export LIBRARY_TENANT_ID, owner MIGRATION_DATABASE_URL and private R2 settings in a trusted operator shell. Confirm the destination. Append `--publish` to each command. The script writes the immutable content path then upserts the tenant's role mapping. A DB failure may leave an unreferenced private object. Repeating the command with the same bytes uses the same key. Keep owner credentials off Render. Use JPEG or PNG up to 5 MB for previews and sample results, and JPEG, PNG or WebP for internal references. Minimum side 300 pixels. Review the manifest before each demo, especially for removed or revoked objects. Disable options and rotate mappings before retiring files.

The seeded packages need no photography of their own. No paid images were created.

## Phase 2.1 approval and revocation

Rehearse migration 0005 and the existing grants before rollout. Coordinate the worker upgrade with migration. Drain legacy queued menus and keep catalogue intake disabled during the transition. Existing mappings start pending. Earlier workers do not enforce approval. Use a trusted owner shell with the target tenant and private bucket verified. Keep the runtime role read-only for this library.

Run the importer with the same option ID, role and reviewed file each time. Use just one flag per invocation.

| Flag        | Effect                                                                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| None        | Validate locally without storage or database access.                                                                                                       |
| `--publish` | Upload private bytes. A new or changed mapping is pending. Repeating an identical key preserves its review state.                                          |
| `--approve` | After human review, read back the private object and compare its type, length and bytes. Approve only the exact current tenant, option, role and hash key. |
| `--revoke`  | Clear approval for that exact mapping without contacting storage. Retain the local file for this operation.                                                |

Review identity, rights, synthetic labels and preview accuracy before approval. Approve prerequisites first and previews last. Approval can immediately expose an option on an enabled tenant. Revoke before retiring an object. There is no continuous R2 polling. If a private object disappears outside the importer, revoke its mapping immediately. Already delivered links may last up to 15 minutes. Roll back by republishing and reviewing the prior bytes. Never restore approval by copying timestamps.

## 80-file batch

The library stays outside the gateway repository. Pass its directory explicitly. No other folder is scanned. In an operator shell set LIBRARY_TENANT_ID, DATABASE_URL and the private R2 settings. Use the local gateway CA certificate if the configured path is specific to the host. The first invocation is read-only.

```sh
node --env-file=.env --import tsx scripts/library.ts --batch ../mvp/resources/catalogue-visual-assets
```

The importer checks 80 distinct manifest paths and digests against decoded files, tenant option IDs, gateway role requirements and current mappings. It checks exact object keys and compares existing bytes. Supabase stores option definitions and mappings. Required roles come from gateway policy. The printed plan digest binds the manifest, tenant, account and bucket. Obtain owner authorization for this target and digest. The digest identifies the plan and does not grant permission.

For an authorized storage-only batch, append `--stage <plan-digest>`. This uses the read-only runtime connection for inventory, requires disabled catalogue intake and creates only missing private keys. It refuses to recreate missing objects behind existing mappings. An interrupted upload can be resumed by repeating the same operation. Staged objects alone cannot activate options.

After separate authorization for migration 0005, apply it through the existing migration workflow with a verified history. Keep catalogue intake disabled. Supply MIGRATION_DATABASE_URL only to the trusted operator process. For an approved batch append `--publish <plan-digest>` to the invocation above. No automatic migration, content approval or activation occurs.

Uploads use conditional creation and readback before mapping. A different existing key for the same role stops the run. An interrupted run may leave a private object with no mapping. Repeat the same plan to verify and reuse it. A successful run reconciles all 80 database mappings and fetches all 39 previews through short-lived signed URLs without logging links. The catalogue must remain disabled until content approval and handset testing are complete. The preflight cannot verify Cloudflare public domain settings or delivery on a phone.

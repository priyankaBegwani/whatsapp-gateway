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

Local sources under the parent workspace's resources directory include vivek-model-01/vivek-character-sheet.webp (sheet), vivek-full-body-front-plate.webp (full), pose sheets 01–04, 05–08 and 09–12, two face references, and studio-warm-grey.png (candidate grey reference). The sheet, full plate and grey file passed local decoding. No R2 objects were checked. Review rights, identity and image content. Supply distinct approved front, side, back and portrait files before enabling Vivek. All six verified roles are required per character. Missing character references keep that character out of the menu. Styles remain available for planning without a character.

Run from the gateway with Node 26. The first command only validates locally.

```sh
node --import tsx scripts/library.ts vivek sheet ../../resources/vivek-model-01/vivek-character-sheet.webp
node --import tsx scripts/library.ts classic preview /approved/classic/preview.jpg
```

For an authorized upload, export LIBRARY_TENANT_ID, owner MIGRATION_DATABASE_URL and private R2 settings in a trusted operator shell. Confirm the destination. Append `--publish` to each command. The script writes the immutable content path then upserts the tenant's role mapping. A DB failure may leave an unreferenced private object. Repeating the command with the same bytes uses the same key. Keep owner credentials off Render. Use JPEG or PNG up to 5 MB for previews and sample results, and JPEG, PNG or WebP for internal references. Minimum side 300 pixels. Review the manifest before each demo, especially for removed or revoked objects. Disable options and rotate mappings before retiring files.

The seeded packages need no photography of their own. No paid images were created.

#!/bin/sh
# The image's short command for an admin locked out of a password instance:
# `docker exec -it dezfil reset-password`. The recovery script reads the data
# directory from DEZFIL_DATA_DIR and asks for what the command line leaves out.
exec node /app/scripts/admin-recover.mjs "$@"

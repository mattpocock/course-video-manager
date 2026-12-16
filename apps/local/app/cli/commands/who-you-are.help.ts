export const WHO_YOU_ARE_HELP = `WHO YOU ARE
  'cvm whoami' prints the Acting User: the User the API runs this cvm as,
  from its token or Login. A User is a Person or an Agent a Person owns; every
  token minted before Users belongs to the Agent 'matt/legacy', owned by matt.
  'cvm logout' logs this machine out. Agents: 'cvm agent --help'.
  An Admin adds a Person with 'cvm user create', which prints a Login Link to
  hand over by hand (there is no email); the Person runs 'cvm login --link
  <link>'. On the author's machine, 'cvm admin login-link <name>' prints one
  straight from the database, for the first sign-in.

EDIT LOG
  'cvm edit-log' lists the Edit Log as NDJSON, newest first: one append-only
  Edit per Draft write, Commit, Revert and Publish, naming its User, Course,
  entity kind, Lineage and action. Filter with --course, --user, --lineage,
  --action, --since and --until.
`;

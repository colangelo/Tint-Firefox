// web-ext configuration — controls what ships to AMO.
// Auto-loaded by `web-ext lint|build|sign` from the working directory.
// Only the extension itself and LICENSE (the MIT notice must travel with the code)
// should be packaged; everything below is excluded.
// (Hidden files/dirs like .git, .github, .amo.env are ignored by web-ext by default.)
module.exports = {
  ignoreFiles: [
    '**/*.md',            // README, CHANGELOG and the other notes
    'justfile',
    'package.sh',
    'icons/src/**',       // SVG masters of the icon family
    'docs/**',
    'assets/**',          // README images
    'web-ext-config.cjs',
    '*.xpi',
    '*.zip',
    '*-source.zip',
    'web-ext-artifacts/**',
    'tests/**',
    'tools/**',
    'internal.just',
    'backlog-schema.toml',
  ],
};

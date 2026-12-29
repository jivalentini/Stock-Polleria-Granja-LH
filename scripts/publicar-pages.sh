#!/bin/sh
# Sube dist-pages/ a la rama gh-pages sin tocar la rama ni los archivos actuales.
set -e
cd "$(git rev-parse --show-toplevel)"
if grep -rqE 'sb_secret_[A-Za-z0-9_-]{8,}' dist-pages; then
  echo "ERROR: hay una clave secreta en la compilación. No se publica." >&2
  exit 1
fi
indice="$(git rev-parse --absolute-git-dir)/indice-pages"
trap 'rm -f "$indice"' EXIT
rm -f "$indice"
GIT_INDEX_FILE="$indice" git --work-tree=dist-pages add -A -f .
arbol=$(GIT_INDEX_FILE="$indice" git write-tree)
padre=$(git ls-remote origin refs/heads/gh-pages | cut -f1)
if [ -n "$padre" ]; then
  git fetch -q origin gh-pages
  commit=$(git commit-tree "$arbol" -p "$padre" -m "Publicar app")
else
  commit=$(git commit-tree "$arbol" -m "Publicar app")
fi
git push origin "$commit:refs/heads/gh-pages"

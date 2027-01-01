#!/bin/zsh
# Двойной клик: запускает викторину и не даёт Mac уснуть.
cd "${0:A:h}" || exit 1
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
if ! command -v node >/dev/null; then echo "Не найден Node.js"; read -k1; exit 1; fi
# Игра уже идёт: просто открываем экран
if curl -s -m 2 http://localhost:2027/tv | grep -q "Новогодняя викторина"; then open http://localhost:2027/pult; exit 0; fi
clear
exec caffeinate -dims node server.js

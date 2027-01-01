#!/bin/zsh
# Двойной клик: ставит голос Деда Мороза (около 1 ГБ). Запускать один раз.
cd "${0:A:h}/voice" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
fail() { echo "\n$1"; exit 1; }
PY=""
for p in python3.12 python3.13 python3.11 python3.10 python3; do
  command -v $p >/dev/null && $p -c 'import sys; sys.exit(sys.version_info < (3, 10))' && PY=$p && break
done
[ -n "$PY" ] || fail "Нужен Python 3.10 или новее: brew install python@3.12"
command -v ffmpeg >/dev/null || echo "Без ffmpeg голос будет звучать проще: brew install ffmpeg"
[ -x env/bin/python ] || $PY -m venv env || fail "Не получилось создать окружение Python"
env/bin/pip install -q torch numpy || fail "Не скачались библиотеки, проверьте интернет и запустите ещё раз"
SUM=2e637606092c9947617004a19c55782e59393a368cff52a2aec5ccdaf9810ada
if ! echo "$SUM  v5_2_ru.pt" | shasum -a 256 -c - >/dev/null 2>&1; then
  curl -fL -o v5_2_ru.pt.part https://models.silero.ai/models/tts/ru/v5_2_ru.pt || fail "Не скачался голос, запустите ещё раз"
  echo "$SUM  v5_2_ru.pt.part" | shasum -a 256 -c - >/dev/null || fail "Файл голоса скачался не целиком, запустите ещё раз"
  mv v5_2_ru.pt.part v5_2_ru.pt
fi
echo "\nГотово. Запускайте «Запустить игру.command»."

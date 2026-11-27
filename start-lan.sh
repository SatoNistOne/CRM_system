#!/usr/bin/env bash
set -euo pipefail

project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
port=5180
vite="$project_dir/client/node_modules/.bin/vite"
preview_pid=""
compose_started=false
compose=(docker compose --project-directory "$project_dir")

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

ipv4_for() {
    ip -o -4 addr show dev "$1" up scope global |
        awk 'NR == 1 { split($4, address, "/"); print address[1] }'
}

find_lan_address() {
    local path interface address
    for path in /sys/class/net/*; do
        [[ -d "$path/wireless" || -e "$path/phy80211" ]] || continue
        address=$(ipv4_for "${path##*/}")
        if [[ -n "$address" ]]; then
            printf '%s\n' "$address"
            return
        fi
    done
    interface=$(ip -4 route show default | awk 'NR == 1 { for (i = 1; i < NF; i++) if ($i == "dev") print $(i + 1) }')
    if [[ -n "$interface" ]]; then
        ipv4_for "$interface"
    fi
}

cleanup() {
    local status=$?
    trap - EXIT
    trap '' INT TERM
    if [[ -n "$preview_pid" ]]; then
        kill "$preview_pid" 2>/dev/null || true
        wait "$preview_pid" 2>/dev/null || true
    fi
    if "$compose_started"; then
        if ! "${compose[@]}" stop; then
            printf '%s\n' 'Не удалось остановить контейнеры CRM.' >&2
            status=1
        fi
    fi
    exit "$status"
}

(( $# <= 1 )) || fail 'Использование — bash start-lan.sh [IP-адрес ноутбука]'
for command in docker npm ip ss curl awk; do
    command -v "$command" >/dev/null || fail "Не найдена команда $command."
done
[[ -x "$vite" ]] || fail 'Сначала выполни npm ci в папке client.'

address=${1:-$(find_lan_address)}
[[ -n "$address" ]] || fail 'Не удалось определить IP. Передай IP ноутбука первым аргументом.'
ip -o -4 addr show up | awk -v expected="$address" '
    { split($4, address, "/"); if (address[1] == expected) found = 1 }
    END { exit !found }
' || fail "На ноутбуке нет активного адреса $address."
[[ -z "$(ss -H -ltn "sport = :$port")" ]] || fail "Порт $port уже занят."

if ! docker info >/dev/null 2>&1; then
    command -v sudo >/dev/null || fail 'Нет доступа к Docker. Проверь, запущен ли Docker.'
    sudo docker info >/dev/null || fail 'Нет доступа к Docker. Проверь, запущен ли Docker.'
    compose=(sudo "${compose[@]}")
fi

cd "$project_dir/client"
npm run build
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
compose_started=true
"${compose[@]}" up --build -d --wait

url="http://$address:$port/"
"$vite" preview --host "$address" --port "$port" --strictPort &
preview_pid=$!
if ! curl --noproxy '*' --fail --silent --output /dev/null --retry 5 --retry-connrefused --retry-delay 1 --max-time 2 "$url"; then
    fail 'Сайт не запустился.'
fi

printf '\nАдрес CRM в сети — %s\nДля остановки сайта и контейнеров CRM нажми Ctrl+C.\n' "$url"
wait "$preview_pid"

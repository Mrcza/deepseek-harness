#!/usr/bin/env bash
# 将 5 态绿幕鲸鱼娘原图（assets/raw/<state>.{jpg,jpeg,png,webp} 及可选 <state>-f2/-f3/-f4...）
# 自动抠除 #00FF00 纯绿背景、计算全帧联合外接框零抖动居中到 480x480 透明画布，
# 并输出轻量透明底 WebP 到 assets/whalechan-<state>.webp。
#
# 特性：
# - 支持任意 N 帧自动探测（<state> 作为第 1 帧，<state>-f2、-f3、-f4... 按序探测）
# - 内置各状态专属播放序列与乒乓往返（pingpong，例如 3 帧拼 4 步顺滑循环）
# - 仅存在单帧时自动回退 cwebp 静态输出；多帧时使用 img2webp 合成动态透明 WebP
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

PLUGIN_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RAW_DIR="$PLUGIN_DIR/assets/raw"
OUT_DIR="$PLUGIN_DIR/assets"

if ! command -v magick >/dev/null 2>&1; then
  echo "缺少 ImageMagick (magick)，请先安装：brew install imagemagick" >&2
  exit 1
fi
if ! command -v cwebp >/dev/null 2>&1; then
  echo "缺少 cwebp，请先安装：brew install webp" >&2
  exit 1
fi

STATES=("pending" "in-progress" "sprint" "achieved" "adjust")
mkdir -p "$RAW_DIR" "$OUT_DIR"

# 返回播放序列规格（格式为 "帧序号:毫秒 ..."，帧序号从 1 开始，1=原图, 2=f2, 3=f3...）
# 可按帧数自动切换 2 帧或 3 帧乒乓顺滑节奏，留足后续扩帧空间
sequence_spec_for_state() {
  local state="$1"
  local count="$2"
  case "${state}:${count}" in
    pending:2)     echo "1:1800 2:420" ;;
    pending:3)     echo "1:1600 2:380 3:900 2:320" ;;
    in-progress:2) echo "1:520 2:520" ;;
    in-progress:3) echo "1:380 3:240 2:420 3:240" ;;
    sprint:2)      echo "1:360 2:360" ;;
    sprint:3)      echo "1:280 3:200 2:300 3:200" ;;
    achieved:2)    echo "1:580 2:580" ;;
    # achieved 3 帧蓄力起跳循环：f3(微蹲蓄力) -> f1(腾空过渡) -> f2(最高点大跳) -> f1(下落缓冲)
    achieved:3)    echo "3:420 1:240 2:540 1:240" ;;
    adjust:2)      echo "1:1800 2:1100" ;;
    # adjust 3 帧低电量过渡循环：f1(困倦举小拳) -> f3(半闭眼抱枕过渡) -> f2(埋脸打盹+电池熄灭) -> f3(微睁过渡)
    adjust:3)      echo "1:1600 3:480 2:1300 3:480" ;;
    *)
      # 任意 N 帧默认生成 pingpong 往返序列（1..N..2）
      local spec=""
      local i
      for ((i = 1; i <= count; i++)); do
        spec+="${i}:420 "
      done
      for ((i = count - 1; i >= 2; i--)); do
        spec+="${i}:420 "
      done
      echo "${spec% }"
      ;;
  esac
}

find_raw_file() {
  local base="$1"
  for ext in jpg jpeg png webp; do
    if [ -f "$RAW_DIR/${base}.${ext}" ]; then
      echo "$RAW_DIR/${base}.${ext}"
      return 0
    fi
  done
  return 1
}

key_green_screen() {
  local src="$1"
  local dst="$2"
  # 1) 基于纯绿幕色相精准抠除背景（保护蓝/白/金/橙/红等角色像素，同时清掉手臂/双腿间内部绿块）
  # 2) 收缩 3px 彻底清除 JPEG 绿白交界处的浅绿晕边，并柔化透明边缘
  magick "$src" \
    -alpha set \
    -fuzz 28% -transparent "#00FF00" \
    -fuzz 22% -transparent "#00FE00" \
    -fuzz 20% -transparent "#12FA12" \
    -channel A -morphology Erode Disk:3 -blur 0x0.6 -level 45%,100% +channel \
    "$dst"
}

TMP_DIR="$(mktemp -d /tmp/whalechan-build.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT

processed=0
for state in "${STATES[@]}"; do
  src1="$(find_raw_file "$state" || true)"
  if [ -z "$src1" ]; then
    echo "跳过 ${state}：未在 ${RAW_DIR} 找到 ${state}.{jpg,jpeg,png,webp}"
    continue
  fi

  # 自动探测 <state>, <state>-f2, <state>-f3, ... 直到断开
  frames=("$src1")
  idx=2
  while true; do
    next_src="$(find_raw_file "${state}-f${idx}" || true)"
    if [ -z "$next_src" ]; then
      break
    fi
    frames+=("$next_src")
    idx=$((idx + 1))
  done

  frame_count="${#frames[@]}"
  out_webp="$OUT_DIR/whalechan-${state}.webp"

  if [ "$frame_count" -ge 2 ] && command -v img2webp >/dev/null 2>&1; then
    # 多帧模式：逐帧抠绿幕，再计算全部帧的联合外接框（union bbox），保证任意动作零跳帧
    keyed_files=()
    for ((i = 1; i <= frame_count; i++)); do
      keyed_png="$TMP_DIR/${state}-${i}-keyed.png"
      key_green_screen "${frames[$((i - 1))]}" "$keyed_png"
      keyed_files+=("$keyed_png")
    done

    union_geom="$(magick "${keyed_files[@]}" -evaluate-sequence max -format "%@" info:)"

    for ((i = 1; i <= frame_count; i++)); do
      magick "$TMP_DIR/${state}-${i}-keyed.png" \
        -crop "$union_geom" +repage \
        -resize 440x440 \
        -background none -gravity center -extent 480x480 \
        "$TMP_DIR/${state}-${i}-aligned.png"
    done

    seq_spec="$(sequence_spec_for_state "$state" "$frame_count")"
    img2webp_args=(-loop 0)
    step_count=0
    for token in $seq_spec; do
      f_idx="${token%%:*}"
      f_delay="${token##*:}"
      img2webp_args+=(-d "$f_delay" -lossy -q 90 "$TMP_DIR/${state}-${f_idx}-aligned.png")
      step_count=$((step_count + 1))
    done

    img2webp "${img2webp_args[@]}" -o "$out_webp" >/dev/null 2>&1

    size_kb=$(( $(stat -f%z "$out_webp") / 1024 ))
    echo "已生成（${frame_count} 帧素材 → ${step_count} 步动态 [${seq_spec}]）: ${out_webp} (${size_kb} KB)"
  else
    # 单帧模式：裁掉多余透明边距并居中归一化到 480x480
    key_green_screen "$src1" "$TMP_DIR/${state}-keyed.png"
    magick "$TMP_DIR/${state}-keyed.png" \
      -trim +repage \
      -resize 440x440 \
      -background none -gravity center -extent 480x480 \
      "$TMP_DIR/${state}-final.png"

    cwebp -quiet -q 90 -alpha_q 100 "$TMP_DIR/${state}-final.png" -o "$out_webp"
    size_kb=$(( $(stat -f%z "$out_webp") / 1024 ))
    echo "已生成（单帧静态）: ${out_webp} (${size_kb} KB)"
  fi

  processed=$((processed + 1))
done

if [ "$processed" -eq 0 ]; then
  echo "未处理任何图片。请先将鲸鱼娘原图保存到 ${RAW_DIR}/，命名为：pending.jpg、in-progress.jpg、sprint.jpg、achieved.jpg、adjust.jpg（可选对应 *-f2/-f3...）" >&2
  exit 1
fi

echo "完成：共生成 ${processed}/5 张透明底 WebP 鲸鱼娘立绘。"

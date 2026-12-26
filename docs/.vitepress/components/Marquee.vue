<script setup lang="ts">
// Adapted from https://github.com/privatenumber/tsx
// MIT License: https://github.com/privatenumber/tsx/blob/master/LICENSE

import {
  useElementSize,
  useElementVisibility,
  useEventListener,
  usePreferredReducedMotion,
  useRafFn,
} from '@vueuse/core'
import { onMounted, useTemplateRef, watch } from 'vue'

function reflow(element: HTMLElement) {
  element.style.display = 'none'
  // eslint-disable-next-line no-void
  void element.offsetHeight
  element.style.display = ''
}

const waitImageLoad = (img: HTMLImageElement) =>
  new Promise<void>((resolve) => {
    if (img.complete) {
      return resolve()
    }

    img.addEventListener('load', () => resolve())
    img.addEventListener('error', () => resolve())
  })

const waitImages = (element: HTMLElement) => {
  const images = element.querySelectorAll('img')
  return Promise.all(
    Array.from(images).map(async (image) => {
      await waitImageLoad(image)
      /**
       * Bug in Safari where preloaded image causes the image to have
       * 0 width.
       * Load the FAQ page then navigating to the index page.
       * Solution is to trigger reflow.
       */
      if (image.offsetWidth === 0) {
        reflow(image)
      }
    }),
  )
}

const props = defineProps<{
  /** Auto-scroll speed, in pixels per second. */
  velocity: number
}>()

/** How long to wait after the user scrolls before auto-scrolling again. */
const RESUME_DELAY = 1000
/** Mouse movement that turns a click into a drag, in pixels. */
const DRAG_THRESHOLD = 4

const $marquee = useTemplateRef('marquee')
const $track = useTemplateRef('track')
const $content = useTemplateRef('content')

const { width } = useElementSize($content)
const isVisible = useElementVisibility($marquee)
const reducedMotion = usePreferredReducedMotion()

let position = 0
let lastScrollLeft = 0
let lastUserScroll = -Infinity
let isHovered = false
let isTouched = false
let drag: { x: number; scrollLeft: number; moved: boolean } | undefined

function scrollTo(marquee: HTMLElement, value: number) {
  position = value
  marquee.scrollLeft = value
  lastScrollLeft = marquee.scrollLeft
  // Browsers may round `scrollLeft`. Move the rest with a transform, otherwise
  // slow scrolling looks jerky.
  $track.value!.style.transform = `translateX(${lastScrollLeft - value}px)`
}

function isPaused(timestamp: number) {
  return (
    reducedMotion.value === 'reduce' ||
    isHovered ||
    isTouched ||
    !!drag ||
    timestamp - lastUserScroll < RESUME_DELAY ||
    !!$marquee.value!.querySelector(':focus-visible')
  )
}

const { pause, resume } = useRafFn(
  ({ delta, timestamp }) => {
    const marquee = $marquee.value
    if (!marquee || !width.value) return

    const { scrollLeft } = marquee
    if (Math.abs(scrollLeft - lastScrollLeft) > 1) {
      // Do not write `scrollLeft` here, it stops momentum scrolling in Safari
      position = lastScrollLeft = scrollLeft
      lastUserScroll = timestamp
    } else if (!isPaused(timestamp)) {
      // `delta` is large after the page was in the background
      const elapsed = Math.min(delta, 100) / 1000
      scrollTo(marquee, position + props.velocity * elapsed)
    }

    // All copies look the same, so jump by one copy before reaching an end
    let offset = 0
    if (position < width.value / 2) offset = width.value
    else if (position >= width.value * 1.5) offset = -width.value
    if (offset) {
      if (drag) drag.scrollLeft += offset
      scrollTo(marquee, position + offset)
    }
  },
  { immediate: false },
)
watch(isVisible, (visible) => (visible ? resume() : pause()), {
  immediate: true,
})

useEventListener($marquee, 'pointerenter', (event) => {
  isHovered = event.pointerType === 'mouse'
})
useEventListener($marquee, 'pointerleave', () => {
  isHovered = false
})

useEventListener(
  $marquee,
  'touchstart',
  () => {
    isTouched = true
  },
  { passive: true },
)
useEventListener($marquee, ['touchend', 'touchcancel'], (event) => {
  isTouched = event.touches.length > 0
  lastUserScroll = performance.now()
})

// Touch devices scroll natively. Dragging is only for the mouse.
useEventListener($marquee, 'pointerdown', (event) => {
  if (event.pointerType !== 'mouse' || event.button !== 0) return
  drag = {
    x: event.clientX,
    scrollLeft: $marquee.value!.scrollLeft,
    moved: false,
  }
})
useEventListener('pointermove', (event) => {
  if (!drag) return
  const distance = event.clientX - drag.x
  if (!drag.moved && Math.abs(distance) < DRAG_THRESHOLD) return
  drag.moved = true
  $marquee.value!.scrollLeft = drag.scrollLeft - distance
})
useEventListener(['pointerup', 'pointercancel'], () => {
  if (!drag) return
  const { moved } = drag
  drag = undefined
  if (!moved) return
  // Do not open the link under the cursor after dragging
  const stop = useEventListener(
    $marquee,
    'click',
    (event) => event.preventDefault(),
    { capture: true },
  )
  setTimeout(stop)
})

onMounted(() => {
  if ($content.value) waitImages($content.value)
})
</script>

<template>
  <div ref="marquee" class="marquee">
    <div ref="track" class="track">
      <div aria-hidden="true"><slot :clone="true" /></div>
      <div ref="content"><slot :clone="false" /></div>
      <div aria-hidden="true"><slot :clone="true" /></div>
    </div>
  </div>
</template>

<style scoped>
.marquee {
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  white-space: nowrap;
  cursor: grab;
  user-select: none;
}

.marquee::-webkit-scrollbar {
  display: none;
}

.marquee:active {
  cursor: grabbing;
}

.track {
  display: flex;
  width: max-content;
}

.track > div {
  flex-shrink: 0;
}
</style>

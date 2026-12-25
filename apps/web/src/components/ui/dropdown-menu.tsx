import { DropdownMenu as MenuPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '@/lib/utils.ts';

/**
 * shadcn/ui's DropdownMenu (a Radix menu), in the round 7 look: a small paper panel under its
 * button (#121: the résumé's Download and ⋯ menus). Radix moves the focus into it, lets the arrow
 * keys walk its items, closes on Escape or a click outside, and hands the focus back to its button.
 * Its panel sits above a sheet or dialog (z-50, later in the page). It is put at the end of the
 * page, outside a `data-mode` wrapper: pass that wrapper as `container` for it to turn dark at night.
 */
const DropdownMenu = MenuPrimitive.Root;
const DropdownMenuTrigger = MenuPrimitive.Trigger;

function DropdownMenuContent({
  className,
  sideOffset = 6,
  align = 'start',
  container,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Content> & { container?: HTMLElement | null }) {
  return (
    <MenuPrimitive.Portal container={container}>
      <MenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        align={align}
        collisionPadding={12}
        className={cn(
          'z-50 grid min-w-44 gap-0.5 rounded-[14px] border border-line bg-paper p-1.5 text-ink shadow-panel outline-none motion-safe:data-[state=closed]:animate-fade-out motion-safe:data-[state=open]:animate-fade-in',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        // At least 40px tall, as every button, so it is easy to tap on a phone.
        'flex min-h-10 cursor-pointer items-center gap-2 rounded-[10px] px-3 py-2 text-sm font-[620] outline-none select-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-unavailable:cursor-not-allowed data-unavailable:opacity-50 data-highlighted:bg-green-wash data-highlighted:text-ink',
        className,
      )}
      {...props}
    />
  );
}

export { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger };

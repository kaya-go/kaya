/**
 * What starts a drag in the library tree: the main mouse button, held and moved.
 *
 * react-arborist's default also starts one from a finger that rests 250 ms on a
 * row. Here a finger scrolls the list and a long press opens the row's menu, so
 * touch is left out.
 */

import type { MouseEvent } from 'react';
import { MouseSensor, useSensor, useSensors, type MouseSensorOptions } from '@dnd-kit/core';
import { isMac } from '../../hooks/shortcutTypes';

/** dnd-kit's MouseSensor refuses only the right button. */
class MainButtonSensor extends MouseSensor {
  static activators = [
    {
      eventName: 'onMouseDown' as const,
      handler: ({ nativeEvent }: MouseEvent, options: MouseSensorOptions) => {
        // Ctrl+press is a right-click on macOS: it has just opened the row's menu.
        if (nativeEvent.button !== 0 || (isMac && nativeEvent.ctrlKey)) return false;
        options.onActivation?.({ event: nativeEvent });
        return true;
      },
    },
  ];
}

/** Far enough that a click with a small slip stays a click. */
const SENSOR_OPTIONS: MouseSensorOptions = { activationConstraint: { distance: 5 } };

export function useLibraryTreeSensors() {
  return useSensors(useSensor(MainButtonSensor, SENSOR_OPTIONS));
}

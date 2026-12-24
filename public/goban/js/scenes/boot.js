/**
 * BootScene: generates every texture, then hands control to the app controller.
 */

import { makeTextures } from './textures.js';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  create() {
    makeTextures(this);
    const onReady = this.registry.get('onReady');
    if (onReady) onReady();
  }
}

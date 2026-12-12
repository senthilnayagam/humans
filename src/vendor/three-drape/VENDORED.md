# Vendored: three-drape

- Source: https://github.com/serdarozturk/three-drape, commit `4628a8e` (2026-12-11)
- Author: Serdar Öztürk. License: Apache License 2.0 (see `LICENSE` and `NOTICE` in this folder)
- Files: the library's `src/` folder, unmodified. The weights file `public/nedo-48.bin` is from the
  same commit.
- three-drape is derived from NeDO (Neural Deformable Optimizer, https://github.com/zhojyu/nedo),
  Apache-2.0, © Jingyu Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin and Anka He Chen. The
  network weights were trained with NeDO's code on its data.

The humans project uses it through `src/physics/drape.js`. To update, copy a newer `src/` over this
folder and the weights file into `public/`.

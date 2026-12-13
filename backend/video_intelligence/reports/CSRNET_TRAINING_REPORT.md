# CSRNet Training Report (New Training Run)

- **Note:** Previous training history was unavailable in the repository; this is a fresh training run from local VGG16-BN weights (`vgg16_bn-6c64b313.pth`).
- **Device:** `NVIDIA GeForce RTX 4050 Laptop GPU` (`cuda`)
- **Dataset:** `C:\Users\prith\Downloads\archive (1)`
- **Splits:** Train `1–1400` (1,400 frames), Val `1421–1700` (280 frames), Test `1721–2000` (280 frames, untouched during training)
- **Hyperparameters:** Epochs=9/15, Batch Size=8, LR=0.0001, Optimizer=AdamW, AMP=True, Patience=6
- **Best Checkpoint:** `models/crowd_counter/best.pt` (Epoch 3, Val MAE=1.5572, Val RMSE=2.0633)

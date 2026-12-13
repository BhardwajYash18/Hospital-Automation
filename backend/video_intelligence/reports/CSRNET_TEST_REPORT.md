# CSRNet Held-Out Test Evaluation Report

- **Checkpoint:** `C:\Users\prith\Downloads\Hospital-Automation-main\Hospital-Automation-main\backend\video_intelligence\models\crowd_counter\best.pt` (Epoch 3)
- **Held-Out Split:** Mall frames `1721–2000` (280 frames, unseen during training/validation)
- **Hardware:** `NVIDIA GeForce RTX 4050 Laptop GPU`

## Metrics
| Metric | Value |
|---|---:|
| MAE (Mean Absolute Error) | 1.7022 |
| RMSE (Root Mean Squared Error) | 2.0852 |
| MAPE (zero-count frames excluded) | 5.3763% |
| Mean Ground-Truth Count | 31.9286 |
| Mean Predicted Count | 31.6477 |
| Count Bias (Pred - GT) | -0.2809 |
| Median Absolute Error | 1.5028 |
| Maximum Absolute Error | 6.7699 |
| Avg Inference Time (ms/frame) | 55.301 ms |
| Inference Throughput (FPS) | 18.08 FPS |
| Peak GPU Memory | 414.8 MB |

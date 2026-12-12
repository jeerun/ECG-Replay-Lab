#ifndef ECG_BCI_MODEL_H
#define ECG_BCI_MODEL_H
#include <stdint.h>

enum {BCI_TRAIN=30, BCI_TEST=15, BCI_EPOCHS=45, BCI_SAMPLES=480, BCI_FEATURES=4};
struct bci_data {
    uint32_t magic;
    int16_t samples[BCI_EPOCHS][2][BCI_SAMPLES];
    uint8_t training_side[BCI_TRAIN];  /* 0 = left, 1 = right. No held-out labels on wire. */
};
struct bci_model {
    double center[2][BCI_FEATURES], variance[BCI_FEATURES];
    double features[BCI_TEST][BCI_FEATURES], score[BCI_TEST];
};
#define BCI_MAGIC 0x31494342u
int bci_infer(const struct bci_data *input, struct bci_model *result);
#endif

/* Fixed two-channel spectral classifier. All parameters are selected before test scoring. */
#include "bci_model.h"
#include <math.h>

enum {WINDOW=160, STRIDE=80, MIN_HZ=8, MAX_HZ=26, BLOCKS=5};
static double real_basis[MAX_HZ+1][WINDOW], imag_basis[MAX_HZ+1][WINDOW];

static double prepare_basis(void) {
    double energy=0;
    const double tau=2.0*acos(-1.0);
    for(int n=0;n<WINDOW;++n) {
        double window=0.5-0.5*cos(tau*n/(WINDOW-1));
        energy+=window*window;
        for(int hz=MIN_HZ;hz<=MAX_HZ;++hz) {
            const double angle=tau*hz*n/WINDOW;
            real_basis[hz][n]=window*cos(angle);
            imag_basis[hz][n]=-window*sin(angle);
        }
    }
    /* One-sided band power from positive 1-Hz bins, averaged across five windows. */
    return 2.0/(BLOCKS*WINDOW*energy);
}

static void channel_power(const int16_t *signal, double scale, double feature[2]) {
    double power[2]={0,0};
    for(int block=0;block<BLOCKS;++block) {
        const int16_t *slice=signal+block*STRIDE;
        for(int hz=MIN_HZ;hz<=MAX_HZ;++hz) {
            double real=0,imag=0;
            for(int n=0;n<WINDOW;++n) {
                real+=slice[n]*real_basis[hz][n];
                imag+=slice[n]*imag_basis[hz][n];
            }
            power[hz<=12?0:1]+=real*real+imag*imag;
        }
    }
    for(int b=0;b<2;++b) feature[b]=log(fmax(power[b]*scale,1e-12));
}

int bci_infer(const struct bci_data *input, struct bci_model *result) {
    if(input->magic!=BCI_MAGIC) return 0;
    int count[2]={0,0};
    double all[BCI_EPOCHS][BCI_FEATURES];
    const double scale=prepare_basis();
    for(int i=0;i<BCI_EPOCHS;++i) {
        channel_power(input->samples[i][0],scale,&all[i][0]);
        channel_power(input->samples[i][1],scale,&all[i][2]);
        if(i<BCI_TRAIN) {
            int group=input->training_side[i];
            if(group>1) return 0;
            ++count[group];
            for(int j=0;j<BCI_FEATURES;++j) result->center[group][j]+=all[i][j];
        }
    }
    if(count[0]<2 || count[1]<2) return 0;
    for(int g=0;g<2;++g)
        for(int j=0;j<BCI_FEATURES;++j) result->center[g][j]/=count[g];
    for(int i=0;i<BCI_TRAIN;++i)
        for(int j=0;j<BCI_FEATURES;++j) {
            const double d=all[i][j]-result->center[input->training_side[i]][j];
            result->variance[j]+=d*d;
        }
    for(int j=0;j<BCI_FEATURES;++j)
        result->variance[j]=fmax(result->variance[j]/(BCI_TRAIN-2),1e-9);
    for(int i=0;i<BCI_TEST;++i) {
        double score=0;
        for(int j=0;j<BCI_FEATURES;++j) {
            double right=result->center[1][j],left=result->center[0][j];
            result->features[i][j]=all[BCI_TRAIN+i][j];
            score+=(right-left)*(result->features[i][j]-(right+left)/2.0)/result->variance[j];
        }
        result->score[i]=score;
    }
    return 1;
}

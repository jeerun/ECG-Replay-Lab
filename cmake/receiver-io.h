/* The test needs the CSV writer. Keep the reference guard out of the
 * product's symbol namespace, including when it ships its own delivery.c. */
#define delivery_flags ecg_ctest_reference_flags
#define delivery_step ecg_ctest_reference_step
#include "ecg-record.c"
#undef delivery_step
#undef delivery_flags

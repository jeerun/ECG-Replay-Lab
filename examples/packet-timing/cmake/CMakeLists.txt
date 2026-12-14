cmake_minimum_required(VERSION 3.20)
option(EXAMPLE_QNX8 "Cross-compile the example for QNX 8 x86-64" OFF)
if(EXAMPLE_QNX8)
  set(CMAKE_TOOLCHAIN_FILE "${CMAKE_CURRENT_LIST_DIR}/../../../cmake/qnx8-x86_64.cmake")
endif()
project(ScreenExample LANGUAGES C)
include(CTest)

# This library has no dependency on ECG Replay Lab.
add_library(screen STATIC screen.c)
target_include_directories(screen PUBLIC .)
target_compile_features(screen PRIVATE c_std_11)
option(DEMO_WRAP_BUG "Treat a wrapped packet number as an older one" OFF)
if(DEMO_WRAP_BUG)
  target_compile_definitions(screen PRIVATE DEMO_WRAP_BUG)
endif()

include("${CMAKE_CURRENT_LIST_DIR}/../../../cmake/ECGReceiver.cmake")
ecg_add_receiver_tests(
  SUITE screen TARGET screen ADAPTER adapter.h
  CAPTURES ../browser.csv ../rollover.csv)

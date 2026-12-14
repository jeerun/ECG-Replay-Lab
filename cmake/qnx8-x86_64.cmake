# Activate the QNX SDP 8 host environment before running CMake.
set(CMAKE_SYSTEM_NAME QNX)
set(CMAKE_SYSTEM_PROCESSOR x86_64)
set(CMAKE_C_COMPILER qcc)
set(CMAKE_C_COMPILER_TARGET gcc_ntox86_64)
set(CMAKE_CXX_COMPILER q++)
set(CMAKE_CXX_COMPILER_TARGET gcc_ntox86_64)
set(CMAKE_SYSROOT "$ENV{QNX_TARGET}")
find_program(CMAKE_AR NAMES ntox86_64-ar REQUIRED NO_CMAKE_FIND_ROOT_PATH)
find_program(CMAKE_RANLIB NAMES ntox86_64-ranlib REQUIRED NO_CMAKE_FIND_ROOT_PATH)

# Some Windows qcc builds pass literal quotes around absolute paths to cc1.
# Keep existing launchers intact when the project has chosen one already.
if(CMAKE_HOST_WIN32 AND "${CMAKE_SOURCE_DIR}${CMAKE_BINARY_DIR}" MATCHES " ")
  foreach(lang C CXX)
    if(NOT CMAKE_${lang}_COMPILER_LAUNCHER)
      set(CMAKE_${lang}_COMPILER_LAUNCHER "${CMAKE_COMMAND}" -P "${CMAKE_CURRENT_LIST_DIR}/qcc-relative.cmake" --)
    endif()
  endforeach()
endif()

cmake_minimum_required(VERSION 3.24)
project(OpenTheDAW VERSION 0.3.0 LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(APPLE)
  enable_language(OBJCXX)
endif()

include(FetchContent)
FetchContent_Declare(JUCE
  URL https://codeload.github.com/juce-framework/JUCE/tar.gz/refs/tags/9.0.7
  URL_HASH SHA256=3c05d36036cd218d4102183e202175a73560b97b083ae3b31a39e02ea012d4d9
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
FetchContent_MakeAvailable(JUCE)

juce_add_console_app(otd-engine PRODUCT_NAME "otd-engine")
target_sources(otd-engine PRIVATE src/main.cpp src/Effects.cpp src/VstHost.cpp src/Synth.cpp src/Media.cpp src/Mixer.cpp src/Player.cpp)
target_compile_definitions(otd-engine PRIVATE
  JUCE_PLUGINHOST_VST3=1 JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_MODAL_LOOPS_PERMITTED=1
  JUCE_DISPLAY_SPLASH_SCREEN=0)
target_link_libraries(otd-engine PRIVATE juce::juce_audio_devices
  juce::juce_audio_formats juce::juce_audio_processors_headless juce::juce_recommended_config_flags)
if(MSVC)
  target_compile_options(otd-engine PRIVATE /utf-8 /bigobj)
endif()

option(OTD_TEST_PLUGIN "Build the local VST3 signal test fixture" OFF)
if(OTD_TEST_PLUGIN)
  juce_add_plugin(OTDTestGain
    COMPANY_NAME "OpenTheDAW" BUNDLE_ID "org.openthedaw.testgain"
    IS_SYNTH FALSE COPY_PLUGIN_AFTER_BUILD FALSE
    PLUGIN_MANUFACTURER_CODE OtDw PLUGIN_CODE TgAn
    FORMATS VST3 PRODUCT_NAME "OTD Test Gain")
  target_sources(OTDTestGain PRIVATE tests/Gain.cpp)
  target_compile_definitions(OTDTestGain PUBLIC
    JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0)
  target_link_libraries(OTDTestGain PRIVATE juce::juce_audio_processors juce::juce_recommended_config_flags)
endif()

// zcurvejs -- version information shared by the C++ core and the addon.
// Keeping the version in a single C++ header means the compiled addon can
// always report exactly which core it was built from.
#ifndef ZCURVE_VERSION_HPP
#define ZCURVE_VERSION_HPP

#define ZCURVE_VERSION_MAJOR 3
#define ZCURVE_VERSION_MINOR 0
#define ZCURVE_VERSION_PATCH 0

// Must match "version" in package.json; the test suite checks it.
#define ZCURVE_VERSION_STRING "3.0.0"

// Short human readable identity of the underlying C++ core.
#define ZCURVE_CORE_ID "zcurve-cpp"

#endif  // ZCURVE_VERSION_HPP

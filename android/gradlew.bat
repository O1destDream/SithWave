@ECHO OFF
SETLOCAL
SET APP_BASE_NAME=SithWave
SET DIR=%~dp0
SET CLASSPATH=%DIR%\gradle\wrapper\gradle-wrapper.jar

IF DEFINED JAVA_HOME (
    SET JAVACMD=%JAVA_HOME%\bin\java.exe
) ELSE (
    SET JAVACMD=java
)

"%JAVACMD%" %JAVA_OPTS% %GRADLE_OPTS% -Dorg.gradle.appname=%APP_BASE_NAME% -classpath "%CLASSPATH%" org.gradle.wrapper.GradleWrapperMain %*
ENDLOCAL

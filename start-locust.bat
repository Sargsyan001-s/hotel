@echo off
cd /d "%~dp0"
py -m pip install locust
if errorlevel 1 goto fail
start "" http://127.0.0.1:9999
py -m locust -f tests/locust_hotel.py --web-host 127.0.0.1 --web-port 9999
:fail
pause

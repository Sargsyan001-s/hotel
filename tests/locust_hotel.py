from locust import HttpUser, task, between

class HotelVisitor(HttpUser):
    host = 'http://127.0.0.1:3000'
    wait_time = between(2, 5)

    @task(3)
    def homepage(self):
        self.client.get('/', timeout=20)

    @task(4)
    def rooms(self):
        self.client.get('/rooms', timeout=20)

    @task(2)
    def rooms_api(self):
        self.client.get('/api/rooms', timeout=20)

    @task(1)
    def health(self):
        self.client.get('/api/health', timeout=20)
